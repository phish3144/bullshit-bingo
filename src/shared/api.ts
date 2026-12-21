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

import type { CardSize, PlayerId, RoomCode, RoomPhase, TermId } from "./model";
import type { ErrorCode } from "./protocol";

export interface CreateRoomRequest {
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
