// Shared domain types for browser and worker. See docs/PLAN.md §8.

export type RoomCode = string; // canonical, e.g. "K7MQ4XZP"
export type PlayerId = string; // public, e.g. "p_8k2m4x9q1z"
export type TermId = string; // "d042" (default list) | "c_x8k2" (custom term)
export type CardSize = 3 | 4 | 5;
export type Line = { kind: "row" | "col"; index: number } | { kind: "diag"; index: 0 | 1 };
export type RoomPhase = "lobby" | "playing";

export interface RoomSettings {
  title: string | null; // max 60 chars
  cardSize: CardSize;
  freeCenter: boolean; // only effective for odd sizes
  maxPlayers: number; // 2–100, default 50
}

export const DEFAULT_SETTINGS: RoomSettings = {
  title: null,
  cardSize: 5,
  freeCenter: true,
  maxPlayers: 50,
};

/** Progress of one player in the current round, visible to everyone. */
export interface Progress {
  playerId: PlayerId;
  marked: number; // marked cells, free field not counted
  cells: number; // cells with a term
  toBingo: number; // 0 = bingo
  grid: number; // bitmask of marked positions incl. free field (bit i = cell i, row-major)
  place: number | null; // 1-based placement once bingo
}

export interface PlayerSummary {
  id: PlayerId;
  name: string;
  color: string; // "c01".."c12", see data/avatars.ts
  emoji: string | null;
  isHost: boolean;
  online: boolean;
  progress: Progress | null; // null = no card in the current round (lobby)
}

export interface Winner {
  playerId: PlayerId;
  name: string;
  place: number;
  at: number; // epoch ms
  elapsedMs: number; // since round start
  line: Line;
}

export interface RoomView {
  code: RoomCode;
  title: string | null;
  phase: RoomPhase;
  hostId: PlayerId;
  settings: RoomSettings;
  termCount: number; // enabled terms in the pool
  locked: boolean; // M2, always false in M1
}

export interface RoundView {
  no: number;
  startedAt: number;
  cardSize: CardSize;
  freeCenter: boolean;
  winners: Winner[]; // ordered by place
}

export interface CardCell {
  id: TermId;
  text: string;
}

/** The player's own card. Only ever sent to its owner. */
export interface CardView {
  cells: (CardCell | null)[]; // row-major, null = free field
  marks: number; // bitmask, free field bit NOT set
  place: number | null;
  winningLine: Line | null;
}

export interface TermView {
  id: TermId;
  text: string;
  source: "default" | "custom";
  enabled: boolean;
}

interface FeedBase {
  seq: number;
  ts: number; // epoch ms
  round: number | null;
}

/** Feed entries. Player-related entries carry the display name at the time of the event. */
export type FeedEvent = FeedBase &
  (
    | { type: "joined"; playerId: PlayerId; name: string }
    | { type: "left"; playerId: PlayerId; name: string; reason: "left" | "kicked" }
    | { type: "renamed"; playerId: PlayerId; from: string; to: string }
    | { type: "marked"; playerId: PlayerId; name: string; termId: TermId; termText: string; cell: number }
    | {
        type: "unmarked";
        playerId: PlayerId;
        name: string;
        termId: TermId;
        termText: string;
        cell: number;
        refSeq: number | null; // seq of the "marked" entry this takes back (render it struck through)
      }
    | { type: "bingo"; playerId: PlayerId; name: string; place: number; line: Line; elapsedMs: number }
    | { type: "roundStarted"; roundNo: number }
    | { type: "roundEnded"; roundNo: number }
    | { type: "hostChanged"; from: PlayerId | null; to: PlayerId; toName: string; reason: "transfer" | "auto" }
    | { type: "termsChanged"; added: number; disabled: number; enabled: number }
  );

export type FeedEventType = FeedEvent["type"];
