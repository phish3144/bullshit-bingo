// Singleton Durable Object "hall" (SQLite): room directory, persistent leaderboard, global term list and defaults.
// Rooms report to it fire-and-forget; the worker reads from it and runs admin changes through it. See src/shared/api.ts.
import { DurableObject } from "cloudflare:workers";
import type {
  AdminTermCreate,
  AdminTermPatch,
  ConfigResponse,
  GlobalDefaults,
  GlobalTerm,
  LeaderboardEntry,
  LeaderboardResponse,
  RoomListResponse,
} from "../shared/api";
import { Hall } from "./hall/hall";
import type { BingoOutcome, BingoReport, ListingReport, RoomSetup } from "./hall/types";
import { asResult, type RpcResult } from "./rpc";

export class HallDO extends DurableObject<Env> {
  readonly hall: Hall;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.hall = new Hall(ctx.storage);
  }

  // ---------- public reads (worker) ----------

  config(): ConfigResponse {
    return this.hall.config();
  }

  /** Enabled global terms + defaults for a new room, in one call. */
  roomSetup(): RoomSetup {
    return this.hall.roomSetup();
  }

  listRooms(): RoomListResponse {
    return { rooms: this.hall.listRooms(Date.now()) };
  }

  leaderboard(): LeaderboardResponse {
    return this.hall.leaderboard();
  }

  // ---------- reports from rooms ----------

  upsertRoom(listing: ListingReport): void {
    this.hall.upsertRoom(listing);
  }

  removeRoom(code: string): void {
    this.hall.removeRoom(code);
  }

  reportBingo(report: BingoReport): BingoOutcome {
    return this.hall.reportBingo(report, Date.now());
  }

  // ---------- admin ----------

  adminTerms(): GlobalTerm[] {
    return this.hall.allTerms();
  }

  adminCreateTerm(input: AdminTermCreate): Promise<RpcResult<GlobalTerm>> {
    return asResult(() => this.hall.createTerm(input));
  }

  adminPatchTerm(id: string, patch: AdminTermPatch): Promise<RpcResult<GlobalTerm>> {
    return asResult(() => this.hall.patchTerm(id, patch));
  }

  adminDeleteTerm(id: string): Promise<RpcResult<null>> {
    return asResult(() => {
      this.hall.deleteTerm(id);
      return null;
    });
  }

  adminSettings(): GlobalDefaults {
    return this.hall.settings();
  }

  adminUpdateSettings(patch: Partial<GlobalDefaults>): GlobalDefaults {
    return this.hall.updateSettings(patch);
  }

  adminDeleteEntry(key: string): Promise<RpcResult<null>> {
    return asResult(() => {
      this.hall.deleteEntry(key);
      return null;
    });
  }

  adminMergeEntries(from: string, into: string): Promise<RpcResult<LeaderboardEntry>> {
    return asResult(() => this.hall.mergeEntries(from, into));
  }

  adminResetLeaderboard(): void {
    this.hall.resetLeaderboard();
  }
}
