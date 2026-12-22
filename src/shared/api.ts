// HTTP API between browser and worker. See docs/PLAN.md §5.2.
//
//   POST /api/rooms                 CreateRoomRequest → 201 CreateRoomResponse | 400 | 429
//   GET  /api/rooms/:code           → 200 RoomInfoResponse | 404 | 429
//   POST /api/rooms/:code/players   JoinRequest → 201 JoinResponse | 404 | 409 room_full | 400 | 429
//   GET  /api/rooms/:code/ws        WebSocket upgrade → 101 | 403 (origin) | 404 | 426
//   GET  /api/health                → 200 { ok: true }
//
// `:code` is accepted in any form parseRoomCode() understands and canonicalised by the worker.
// Errors are always JSON: ApiError.

import type { TermCategory } from "./data/default-terms.de";
import type { CardSize, PlayerId, RoomCode, RoomPhase, TermId } from "./model";
import type { ErrorCode } from "./protocol";

export interface CreateRoomRequest {
  // terms.disabledDefaults: ids from ConfigResponse.terms the host deselected.
  // settings.maxPlayers defaults to GlobalDefaults.maxPlayers; the room TTL always comes from GlobalDefaults.
  host: { name: string; color?: string; emoji?: string | null };
  settings: {
    title?: string | null;
    cardSize: CardSize;
    freeCenter: boolean;
    maxPlayers?: number;
  };
  terms: {
    disabledDefaults: TermId[]; // ids from DEFAULT_TERMS the host deselected
    custom: string[]; // own terms, one per entry
  };
}

export interface CreateRoomResponse {
  code: RoomCode;
  playerId: PlayerId;
  token: string;
  name: string; // normalised name as stored
}

export interface RoomInfoResponse {
  code: RoomCode;
  title: string | null;
  phase: RoomPhase;
  playerCount: number;
  maxPlayers: number;
  cardSize: CardSize;
}

export interface JoinRequest {
  name: string;
  color?: string;
  emoji?: string | null;
}

export interface JoinResponse {
  playerId: PlayerId;
  token: string;
  name: string;
  nameAdjusted: boolean; // true if a suffix like " 2" was added
}

export interface ApiError {
  error: ErrorCode;
  message: string; // German, safe to show to users
}

/** localStorage entry per room on the client: key `bsb:v1:room:<CODE>`. */
export interface StoredIdentity {
  playerId: PlayerId;
  token: string;
  name: string;
  savedAt: number;
}

export const storageKey = (code: RoomCode) => `bsb:v1:room:${code}`;

// =====================================================================================================
// Hall: room directory, leaderboard, global config and admin (docs/PLAN.md §17).
// Backed by one singleton Durable Object (HallDO). Rooms report to it; nothing here is per room.
// =====================================================================================================
//
// Public:
//   GET  /api/config                     → 200 ConfigResponse
//   GET  /api/rooms                      → 200 RoomListResponse   (open rooms, most recently active first)
//   GET  /api/leaderboard                → 200 LeaderboardResponse
//
// Admin (password from the ADMIN_PASSWORD secret; all other admin routes need `Authorization: Bearer <token>`):
//   POST   /api/admin/login              AdminLoginRequest → 200 AdminLoginResponse | 401 not_authenticated | 429 | 503 admin_disabled
//   GET    /api/admin/rooms/:code        → 200 AdminRoomResponse | 404
//   POST   /api/admin/rooms/:code/close  → 204   (sockets get 4004, room is deleted)
//   POST   /api/admin/rooms/:code/kick   AdminKickRequest → 204   (socket gets 4003)
//   GET    /api/admin/terms              → 200 AdminTermsResponse  (all global terms incl. disabled)
//   POST   /api/admin/terms              AdminTermCreate → 201 { term: GlobalTerm }
//   PATCH  /api/admin/terms/:id          AdminTermPatch → 200 { term: GlobalTerm }
//   DELETE /api/admin/terms/:id          → 204   (only source "admin"; built-in defaults can only be disabled → 400)
//   GET    /api/admin/settings           → 200 GlobalDefaults
//   PUT    /api/admin/settings           Partial<GlobalDefaults> → 200 GlobalDefaults
//   DELETE /api/admin/leaderboard/:key   → 204
//   POST   /api/admin/leaderboard/merge  AdminMergeRequest → 200 { entry: LeaderboardEntry }
//   POST   /api/admin/leaderboard/reset  → 204
// Missing/invalid/expired token → 401 not_authenticated. Admin changes to terms and defaults apply to NEW rooms only.

/** A term of the global (admin-maintained) default list. Built-ins have ids d001…, admin-added ones a_… */
export interface GlobalTerm {
  id: TermId;
  text: string;
  category: TermCategory;
  source: "default" | "admin";
  enabled: boolean;
}

export interface GlobalDefaults {
  cardSize: CardSize; // preselected on the create screen
  freeCenter: boolean;
  maxPlayers: number; // 2–100
  roomTtlHours: number; // inactivity until a room is deleted, 1–168 (hard max age stays 7 days)
  minPlayersForLeaderboard: number; // a bingo counts only if the round had at least this many players with a card, 1–10
}

export const GLOBAL_DEFAULTS_INITIAL: GlobalDefaults = {
  cardSize: 5,
  freeCenter: true,
  maxPlayers: 50,
  roomTtlHours: 24,
  minPlayersForLeaderboard: 2,
};

export interface ConfigResponse {
  /** Enabled global terms only, in display order. `CreateRoomRequest.terms.disabledDefaults` refers to these ids. */
  terms: { id: TermId; text: string; category: TermCategory }[];
  categories: { id: TermCategory; label: string }[];
  defaults: GlobalDefaults;
}

export interface RoomListing {
  code: RoomCode;
  title: string | null;
  hostName: string;
  phase: RoomPhase;
  round: number; // 0 = lobby
  playerCount: number; // active players (online or not)
  maxPlayers: number;
  cardSize: CardSize;
  createdAt: number;
  updatedAt: number; // last change reported by the room
}

export interface RoomListResponse {
  rooms: RoomListing[];
}

/** Points per placement: index 0 = 1st place. Places beyond get 0 points but still count as a bingo. */
export const LEADERBOARD_POINTS = [3, 2, 1] as const;

export interface LeaderboardEntry {
  key: string; // nameKey (see shared/names.ts): "Kevin", "kevin " and "K.evin" share one entry
  name: string; // last display name used
  points: number;
  wins: number; // 1st places
  seconds: number;
  thirds: number;
  bingos: number; // all bingos incl. places > 3
  lastAt: number;
}

export interface LeaderboardResponse {
  /** Sorted: points desc, wins desc, bingos desc, lastAt asc. At most 100 entries. */
  entries: LeaderboardEntry[];
  minPlayers: number; // current GlobalDefaults.minPlayersForLeaderboard, shown as a hint
}

export interface AdminLoginRequest {
  password: string;
}

export interface AdminLoginResponse {
  token: string; // keep in sessionStorage; send as `Authorization: Bearer <token>`
  expiresAt: number; // epoch ms, 12 h after login
}

export interface AdminPlayer {
  id: PlayerId;
  name: string;
  isHost: boolean;
  online: boolean;
}

export interface AdminRoomResponse {
  room: RoomListing;
  players: AdminPlayer[]; // active players only
}

export interface AdminKickRequest {
  playerId: PlayerId;
}

export interface AdminTermsResponse {
  terms: GlobalTerm[];
}

export interface AdminTermCreate {
  text: string;
  category: TermCategory;
}

export interface AdminTermPatch {
  text?: string;
  category?: TermCategory;
  enabled?: boolean;
}

export interface AdminMergeRequest {
  from: string; // entry key to fold into `into` (points etc. are added, `from` is deleted)
  into: string;
}

/** sessionStorage key for the admin token on the client. */
export const ADMIN_TOKEN_KEY = "bsb:v1:admin";
/** localStorage key for the last used player name/avatar (one-click join from the room list). */
export const LAST_IDENTITY_KEY = "bsb:v1:last-identity";
export interface LastIdentity {
  name: string;
  color?: string;
  emoji?: string | null;
}
