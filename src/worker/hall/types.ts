// Contract between rooms (RoomDO), the worker and the hall (HallDO). Internal, not part of the HTTP API.
import type { GlobalDefaults, RoomListing } from "../../shared/api";
import type { PlayerId, TermId } from "../../shared/model";

/** Listing as reported by a room. `ttlMs` (the room's inactivity TTL) is only used by the hall to prune. */
export interface ListingReport extends RoomListing {
  ttlMs: number;
}

/** One bingo, reported by the room right after it was placed. */
export interface BingoReport {
  roomCode: string;
  roundNo: number;
  playerId: PlayerId;
  name: string;
  place: number; // 1-based
  playersInRound: number; // players with a card in this round at the time of the bingo
}

export type BingoOutcome =
  | { counted: true; key: string; points: number }
  | { counted: false; reason: "too_few_players" | "duplicate" | "invalid" };

/** What a room needs from the hall on creation (one RPC). */
export interface RoomSetup {
  terms: { id: TermId; text: string }[]; // enabled global terms, display order
  defaults: GlobalDefaults;
}

/**
 * How the room engine talks to the hall. Calls are fire-and-forget: they must never block or break room
 * processing. The engine only calls them after its SQLite transaction committed.
 */
export interface HallReporter {
  upsertRoom(listing: ListingReport): void;
  removeRoom(code: string): void;
  reportBingo(report: BingoReport): void;
}

export const NO_REPORTER: HallReporter = {
  upsertRoom() {},
  removeRoom() {},
  reportBingo() {},
};
