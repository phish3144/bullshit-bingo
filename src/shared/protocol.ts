// WebSocket protocol between browser and RoomDO. See docs/PLAN.md §5.3.
// This file holds the TypeScript contract only; runtime validation schemas live in protocol.schema.ts.
//
// Rules:
// - JSON text frames, field `t` is the type. Exception: heartbeat. The client sends the plain text "ping"
//   every 25 s; the runtime answers "pong" via setWebSocketAutoResponse without waking the DO.
// - The first client message must be `hello`. Anything else before it closes the socket with 4001.
// - Actions carry a client id `cid`. The server answers the sender with `ack { cid }` or `error { cid, code }`.
//   The UI marks optimistically and rolls back on `error`.
// - Every broadcast carries a monotonically increasing `seq` (room-wide). Clients drop `seq <= lastSeq`.
//   On a gap (`seq > lastSeq + 1`) the client sends `resync` and gets a fresh `welcome`.
//   `roundStarted` is sent individually to each socket (own card) but with the same `seq` for everyone.
// - Incoming messages larger than 4 KB are rejected (`too_large`).

import type {
  CardSize,
  CardView,
  FeedEvent,
  PlayerId,
  PlayerSummary,
  Progress,
  RoomSettings,
  RoomView,
  RoundView,
  TermId,
  TermView,
  Winner,
} from "./model";

export const PROTOCOL_VERSION = 1;
export const MAX_MESSAGE_BYTES = 4096;
export const HEARTBEAT_PING = "ping";
export const HEARTBEAT_PONG = "pong";
export const HEARTBEAT_INTERVAL_MS = 25_000;
export const HEARTBEAT_TIMEOUT_MS = 10_000;
export const FEED_LIMIT_CLIENT = 50; // entries sent in `welcome`

// ---------- Client → Server ----------

export type ClientMessage =
  | { t: "hello"; v: number; token: string }
  | { t: "mark"; cid: string; round: number; cell: number }
  | { t: "unmark"; cid: string; round: number; cell: number }
  | { t: "rename"; cid: string; name: string }
  | { t: "avatar"; cid: string; color: string; emoji: string | null }
  | { t: "resync" }
  | { t: "leave" }
  | { t: "host:start"; cid: string }
  | { t: "host:newRound"; cid: string; settings?: { cardSize?: CardSize; freeCenter?: boolean } }
  | { t: "host:terms"; cid: string; add: string[]; disable: TermId[]; enable: TermId[] }
  | ({ t: "host:settings"; cid: string } & Partial<
      Pick<RoomSettings, "title" | "cardSize" | "freeCenter" | "maxPlayers">
    >)
  | { t: "host:kick"; cid: string; playerId: PlayerId }
  | { t: "host:transfer"; cid: string; playerId: PlayerId }
  | { t: "host:close"; cid: string };

export type ClientMessageType = ClientMessage["t"];

// ---------- Server → Client ----------

export interface WelcomeMessage {
  t: "welcome";
  seq: number; // current room seq; client sets lastSeq to this
  you: { playerId: PlayerId; isHost: boolean };
  room: RoomView;
  round: RoundView | null; // null in lobby
  card: CardView | null; // own card of the current round
  players: PlayerSummary[];
  feed: FeedEvent[]; // oldest first, at most FEED_LIMIT_CLIENT
  terms?: TermView[]; // only for the host (term editor)
}

export type ServerMessage =
  | WelcomeMessage
  | { t: "ack"; cid: string }
  | { t: "error"; cid?: string; code: ErrorCode; message: string }
  | { t: "player"; seq: number; player: PlayerSummary; ev?: FeedEvent } // joined / renamed / avatar / host flag
  | { t: "presence"; seq: number; playerId: PlayerId; online: boolean }
  | { t: "playerLeft"; seq: number; playerId: PlayerId; ev: FeedEvent }
  | { t: "marked"; seq: number; ev: Extract<FeedEvent, { type: "marked" }>; progress: Progress }
  | { t: "unmarked"; seq: number; ev: Extract<FeedEvent, { type: "unmarked" }>; progress: Progress }
  | { t: "bingo"; seq: number; ev: Extract<FeedEvent, { type: "bingo" }>; winner: Winner }
  | {
      t: "roundStarted";
      seq: number;
      room: RoomView;
      round: RoundView;
      card: CardView | null; // own new card (null for spectators)
      players: PlayerSummary[]; // progress reset
      ev: Extract<FeedEvent, { type: "roundStarted" }>;
    }
  | { t: "roundEnded"; seq: number; roundNo: number; winners: Winner[]; ev: Extract<FeedEvent, { type: "roundEnded" }> }
  | { t: "room"; seq: number; room: RoomView; terms?: TermView[]; ev?: FeedEvent } // settings, host change, term count
  | { t: "feed"; seq: number; ev: FeedEvent }; // other feed events

export type ServerMessageType = ServerMessage["t"];

// ---------- Codes ----------

export const CLOSE_CODES = {
  TOKEN_INVALID: 4001, // token missing/invalid → forget token, show name form
  KICKED: 4003, // end screen, no reconnect
  ROOM_GONE: 4004, // room closed or expired → end screen, no reconnect
  POLICY: 4008, // rate limit / protocol violation
  REPLACED: 4009, // replaced by a newer socket of the same player
  VERSION: 4400, // protocol version outdated → "Neue Version – bitte neu laden"
} as const;

export const ERROR_CODES = [
  "bad_request",
  "too_large",
  "not_authenticated",
  "forbidden",
  "not_found",
  "room_full",
  "round_not_running",
  "stale_round",
  "cell_invalid",
  "cell_locked",
  "name_invalid",
  "name_taken",
  "terms_invalid",
  "pool_too_small",
  "rate_limited",
  "internal", // unexpected server error (HTTP 500/503); safe to retry
  "admin_disabled", // admin mode not configured (no ADMIN_PASSWORD secret) → HTTP 503
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];
