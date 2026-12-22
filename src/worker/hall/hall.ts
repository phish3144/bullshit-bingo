// Logic of the singleton HallDO: global term list, defaults for new rooms, room directory and leaderboard.
// All methods are synchronous (SQLite in the Durable Object); multi-statement writes use one transactionSync.
import {
  type ConfigResponse,
  type GlobalDefaults,
  type GlobalTerm,
  LEADERBOARD_POINTS,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type RoomListing,
} from "../../shared/api";
import { ACTIVE_DEFAULT_TERMS, TERM_CATEGORIES, type TermCategory } from "../../shared/data/default-terms.de";
import type { CardSize, RoomPhase } from "../../shared/model";
import { nameKey, normalizeName } from "../../shared/names";
import { randomBase32 } from "../../shared/random";
import { duplicateTermMessage, MAX_GLOBAL_ACTIVE_TERMS, validateTerm } from "../../shared/terms";
import { AppError } from "../errors";
import { ROOM_MAX_AGE_MS } from "../room/constants";
import { applyDefaultsPatch, normalizeDefaults } from "./defaults";
import { HALL_SCHEMA_STATEMENTS, HALL_SCHEMA_VERSION } from "./schema";
import type { BingoOutcome, BingoReport, ListingReport, RoomSetup } from "./types";

export const LEADERBOARD_LIMIT = 100;
export const DIRECTORY_LIMIT = 100;
/** Directory entries are dropped this long after they should have expired (missed removal report). */
export const DIRECTORY_GRACE_MS = 60 * 60 * 1000;
/** A directory entry is dead if the room should have expired an hour ago (bindings: grace, now, max age, now). */
const DEAD_ROOM = "updated_at + ttl_ms + ? < ? OR created_at + ? < ?";
/** Pruning dead directory entries runs at most this often. */
const DIRECTORY_PRUNE_INTERVAL_MS = 60_000;
/** Idempotency records outlive the longest possible room. */
export const SCORED_RETENTION_MS = ROOM_MAX_AGE_MS + 24 * 60 * 60 * 1000;

export const TERM_NOT_FOUND = "Diesen Begriff gibt es nicht (mehr).";
export const BUILTIN_NOT_DELETABLE =
  "Begriffe aus der mitgelieferten Standardliste lassen sich nicht löschen – nur deaktivieren.";
export const TOO_MANY_ACTIVE = `Höchstens ${MAX_GLOBAL_ACTIVE_TERMS} aktive Standardbegriffe. Deaktiviere zuerst einen anderen.`;
export const ENTRY_NOT_FOUND = "Diesen Eintrag gibt es nicht (mehr).";
export const MERGE_SELF = "Ein Eintrag lässt sich nicht mit sich selbst zusammenführen.";

type Row = Record<string, SqlStorageValue>;
const num = (v: SqlStorageValue | undefined): number => Number(v ?? 0);
const str = (v: SqlStorageValue | undefined): string => String(v ?? "");

const CATEGORY_ORDER = new Map<string, number>(TERM_CATEGORIES.map((c, i) => [c.id, i]));

interface TermRecord extends GlobalTerm {
  key: string;
  rowid: number;
}

function toTerm(r: Row): TermRecord {
  return {
    id: str(r.id),
    text: str(r.text),
    key: str(r.key),
    category: str(r.category) as TermCategory,
    source: str(r.source) === "admin" ? "admin" : "default",
    enabled: num(r.enabled) === 1,
    rowid: num(r.rowid),
  };
}

const publicTerm = ({ id, text, category, source, enabled }: TermRecord): GlobalTerm => ({
  id,
  text,
  category,
  source,
  enabled,
});

function toListing(r: Row): RoomListing {
  return {
    code: str(r.code),
    title: r.title === null || r.title === undefined ? null : str(r.title),
    hostName: str(r.host_name),
    phase: str(r.phase) as RoomPhase,
    round: num(r.round),
    playerCount: num(r.player_count),
    maxPlayers: num(r.max_players),
    cardSize: num(r.card_size) as CardSize,
    createdAt: num(r.created_at),
    updatedAt: num(r.updated_at),
  };
}

function toEntry(r: Row): LeaderboardEntry {
  return {
    key: str(r.key),
    name: str(r.name),
    points: num(r.points),
    wins: num(r.wins),
    seconds: num(r.seconds),
    thirds: num(r.thirds),
    bingos: num(r.bingos),
    lastAt: num(r.last_at),
  };
}

/** Points for a placement (1st = 3, 2nd = 2, 3rd = 1, later places 0). */
export function pointsFor(place: number): number {
  return LEADERBOARD_POINTS[place - 1] ?? 0;
}

export class Hall {
  private ready = false;
  private termCache: TermRecord[] | null = null;
  private settingsCache: GlobalDefaults | null = null;
  private lastPrune = 0;

  constructor(private readonly storage: DurableObjectStorage) {}

  private get sql(): SqlStorage {
    return this.storage.sql;
  }

  private all(query: string, ...bindings: unknown[]): Row[] {
    return this.sql.exec<Row>(query, ...bindings).toArray();
  }

  private first(query: string, ...bindings: unknown[]): Row | null {
    return this.all(query, ...bindings)[0] ?? null;
  }

  private run(query: string, ...bindings: unknown[]): void {
    this.sql.exec(query, ...bindings);
  }

  private tx<T>(fn: () => T): T {
    try {
      return this.storage.transactionSync(fn);
    } catch (e) {
      this.termCache = null;
      this.settingsCache = null;
      throw e;
    }
  }

  // =====================================================================================================
  // Setup
  // =====================================================================================================

  /** Creates the schema and adds built-in terms that are not stored yet (first use, or new ones in a release). */
  ensure(): void {
    if (this.ready) return;
    this.tx(() => {
      for (const stmt of HALL_SCHEMA_STATEMENTS) this.run(stmt);
      this.run(
        `INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)`,
        JSON.stringify(HALL_SCHEMA_VERSION),
      );
      this.syncBuiltinTerms();
    });
    this.ready = true;
  }

  /**
   * Built-ins can only be disabled, never deleted, so a built-in id that is not stored is new: insert it (enabled
   * while there is room below MAX_GLOBAL_ACTIVE_TERMS). Admin edits of existing built-ins are never touched.
   */
  private syncBuiltinTerms(): void {
    const rows = this.all(`SELECT id, key, enabled FROM terms`);
    const ids = new Set(rows.map((r) => str(r.id)));
    const keys = new Set(rows.map((r) => str(r.key)));
    let active = rows.filter((r) => num(r.enabled) === 1).length;
    for (const d of ACTIVE_DEFAULT_TERMS) {
      if (ids.has(d.id)) continue;
      const check = validateTerm(d.text);
      if (!check.ok || keys.has(check.key)) continue;
      const enabled = active < MAX_GLOBAL_ACTIVE_TERMS;
      // Trusted text from the bundled list, stored verbatim (NFKC would turn "…" into "...").
      this.run(
        `INSERT INTO terms (id, text, key, category, source, enabled) VALUES (?, ?, ?, ?, 'default', ?)`,
        d.id,
        d.text,
        check.key,
        d.category,
        enabled ? 1 : 0,
      );
      keys.add(check.key);
      if (enabled) active++;
    }
    this.termCache = null;
  }

  // =====================================================================================================
  // Settings & terms
  // =====================================================================================================

  settings(): GlobalDefaults {
    this.ensure();
    if (!this.settingsCache) {
      const row = this.first(`SELECT value FROM meta WHERE key = 'settings'`);
      this.settingsCache = normalizeDefaults(row ? JSON.parse(str(row.value)) : null);
    }
    return { ...this.settingsCache };
  }

  updateSettings(patch: Partial<GlobalDefaults>): GlobalDefaults {
    const next = applyDefaultsPatch(this.settings(), patch);
    this.run(`INSERT OR REPLACE INTO meta (key, value) VALUES ('settings', ?)`, JSON.stringify(next));
    this.settingsCache = next;
    return { ...next };
  }

  /** All terms in display order: category order of TERM_CATEGORIES, then insertion order. */
  private terms(): TermRecord[] {
    this.ensure();
    if (!this.termCache) {
      this.termCache = this.all(`SELECT rowid, * FROM terms`)
        .map(toTerm)
        .sort(
          (a, b) =>
            (CATEGORY_ORDER.get(a.category) ?? 99) - (CATEGORY_ORDER.get(b.category) ?? 99) || a.rowid - b.rowid,
        );
    }
    return this.termCache;
  }

  allTerms(): GlobalTerm[] {
    return this.terms().map(publicTerm);
  }

  config(): ConfigResponse {
    return {
      terms: this.terms()
        .filter((t) => t.enabled)
        .map(({ id, text, category }) => ({ id, text, category })),
      categories: TERM_CATEGORIES.map((c) => ({ ...c })),
      defaults: this.settings(),
    };
  }

  roomSetup(): RoomSetup {
    return {
      terms: this.terms()
        .filter((t) => t.enabled)
        .map(({ id, text }) => ({ id, text })),
      defaults: this.settings(),
    };
  }

  private termById(id: string): TermRecord {
    const t = this.terms().find((x) => x.id === id);
    if (!t) throw new AppError("not_found", TERM_NOT_FOUND);
    return t;
  }

  private checkTermText(raw: string, exceptId: string | null): { text: string; key: string } {
    const check = validateTerm(raw);
    if (!check.ok) throw new AppError("terms_invalid", check.message);
    const clash = this.terms().find((t) => t.key === check.key && t.id !== exceptId);
    if (clash) throw new AppError("terms_invalid", duplicateTermMessage(clash.text));
    return { text: check.text, key: check.key };
  }

  private activeCount(): number {
    return this.terms().filter((t) => t.enabled).length;
  }

  createTerm(input: { text: string; category: TermCategory }): GlobalTerm {
    const { text, key } = this.checkTermText(input.text, null);
    if (this.activeCount() >= MAX_GLOBAL_ACTIVE_TERMS) throw new AppError("terms_invalid", TOO_MANY_ACTIVE);
    const ids = new Set(this.terms().map((t) => t.id));
    let id = `a_${randomBase32(8)}`;
    while (ids.has(id)) id = `a_${randomBase32(8)}`;
    this.run(
      `INSERT INTO terms (id, text, key, category, source, enabled) VALUES (?, ?, ?, ?, 'admin', 1)`,
      id,
      text,
      key,
      input.category,
    );
    this.termCache = null;
    return publicTerm(this.termById(id));
  }

  patchTerm(id: string, patch: { text?: string; category?: TermCategory; enabled?: boolean }): GlobalTerm {
    const t = this.termById(id);
    const next = { text: t.text, key: t.key, category: t.category, enabled: t.enabled };
    if (patch.text !== undefined) {
      const checked = this.checkTermText(patch.text, t.id);
      next.text = checked.text;
      next.key = checked.key;
    }
    if (patch.category !== undefined) next.category = patch.category;
    if (patch.enabled !== undefined) {
      if (patch.enabled && !t.enabled && this.activeCount() >= MAX_GLOBAL_ACTIVE_TERMS) {
        throw new AppError("terms_invalid", TOO_MANY_ACTIVE);
      }
      next.enabled = patch.enabled;
    }
    this.run(
      `UPDATE terms SET text = ?, key = ?, category = ?, enabled = ? WHERE id = ?`,
      next.text,
      next.key,
      next.category,
      next.enabled ? 1 : 0,
      id,
    );
    this.termCache = null;
    return publicTerm(this.termById(id));
  }

  deleteTerm(id: string): void {
    const t = this.termById(id);
    if (t.source !== "admin") throw new AppError("bad_request", BUILTIN_NOT_DELETABLE);
    this.run(`DELETE FROM terms WHERE id = ?`, id);
    this.termCache = null;
  }

  // =====================================================================================================
  // Room directory
  // =====================================================================================================

  upsertRoom(l: ListingReport): void {
    this.ensure();
    this.run(
      `INSERT OR REPLACE INTO rooms
         (code, title, host_name, phase, round, player_count, max_players, card_size, created_at, updated_at, ttl_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      l.code,
      l.title,
      l.hostName,
      l.phase,
      l.round,
      l.playerCount,
      l.maxPlayers,
      l.cardSize,
      l.createdAt,
      l.updatedAt,
      l.ttlMs,
    );
  }

  removeRoom(code: string): void {
    this.ensure();
    this.run(`DELETE FROM rooms WHERE code = ?`, code);
  }

  /** Drops entries of rooms that must be gone by now (missed removal reports). Throttled unless `force`. */
  pruneRooms(now: number, force = false): void {
    this.ensure();
    if (!force && now - this.lastPrune < DIRECTORY_PRUNE_INTERVAL_MS) return;
    this.lastPrune = now;
    this.run(
      `DELETE FROM rooms WHERE ${DEAD_ROOM}`,
      DIRECTORY_GRACE_MS,
      now,
      ROOM_MAX_AGE_MS + DIRECTORY_GRACE_MS,
      now,
    );
  }

  /** Open rooms, most recently active first. Entries that look dead are never listed (and pruned now and then). */
  listRooms(now: number): RoomListing[] {
    this.pruneRooms(now);
    return this.all(
      `SELECT * FROM rooms WHERE NOT (${DEAD_ROOM}) ORDER BY updated_at DESC, code LIMIT ?`,
      DIRECTORY_GRACE_MS,
      now,
      ROOM_MAX_AGE_MS + DIRECTORY_GRACE_MS,
      now,
      DIRECTORY_LIMIT,
    ).map(toListing);
  }

  // =====================================================================================================
  // Leaderboard
  // =====================================================================================================

  reportBingo(r: BingoReport, now: number): BingoOutcome {
    this.ensure();
    if (!Number.isInteger(r.place) || r.place < 1 || !r.roomCode || !r.playerId) {
      return { counted: false, reason: "invalid" };
    }
    if (r.playersInRound < this.settings().minPlayersForLeaderboard)
      return { counted: false, reason: "too_few_players" };
    const name = normalizeName(r.name);
    const key = nameKey(name);
    if (!key) return { counted: false, reason: "invalid" };
    const seen = this.first(
      `SELECT 1 AS x FROM scored WHERE room_code = ? AND round_no = ? AND player_id = ?`,
      r.roomCode,
      r.roundNo,
      r.playerId,
    );
    if (seen) return { counted: false, reason: "duplicate" };
    const points = pointsFor(r.place);
    this.tx(() => {
      this.run(
        `INSERT INTO scored (room_code, round_no, player_id, at) VALUES (?, ?, ?, ?)`,
        r.roomCode,
        r.roundNo,
        r.playerId,
        now,
      );
      this.run(
        `INSERT INTO leaderboard (key, name, points, wins, seconds, thirds, bingos, last_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(key) DO UPDATE SET
           name = excluded.name,
           points = points + excluded.points,
           wins = wins + excluded.wins,
           seconds = seconds + excluded.seconds,
           thirds = thirds + excluded.thirds,
           bingos = bingos + 1,
           last_at = MAX(last_at, excluded.last_at)`,
        key,
        name,
        points,
        r.place === 1 ? 1 : 0,
        r.place === 2 ? 1 : 0,
        r.place === 3 ? 1 : 0,
        now,
      );
      this.run(`DELETE FROM scored WHERE at < ?`, now - SCORED_RETENTION_MS);
    });
    return { counted: true, key, points };
  }

  leaderboard(): LeaderboardResponse {
    this.ensure();
    const entries = this.all(
      `SELECT * FROM leaderboard ORDER BY points DESC, wins DESC, bingos DESC, last_at ASC, key LIMIT ?`,
      LEADERBOARD_LIMIT,
    ).map(toEntry);
    return { entries, minPlayers: this.settings().minPlayersForLeaderboard };
  }

  entry(key: string): LeaderboardEntry | null {
    this.ensure();
    const r = this.first(`SELECT * FROM leaderboard WHERE key = ?`, key);
    return r ? toEntry(r) : null;
  }

  deleteEntry(key: string): void {
    if (!this.entry(key)) throw new AppError("not_found", ENTRY_NOT_FOUND);
    this.run(`DELETE FROM leaderboard WHERE key = ?`, key);
  }

  /** Folds `from` into `into` (all counters added, latest lastAt kept, `into` keeps its name); `from` is deleted. */
  mergeEntries(from: string, into: string): LeaderboardEntry {
    if (from === into) throw new AppError("bad_request", MERGE_SELF);
    const a = this.entry(from);
    const b = this.entry(into);
    if (!a || !b) throw new AppError("not_found", ENTRY_NOT_FOUND);
    this.tx(() => {
      this.run(
        `UPDATE leaderboard SET points = ?, wins = ?, seconds = ?, thirds = ?, bingos = ?, last_at = ? WHERE key = ?`,
        a.points + b.points,
        a.wins + b.wins,
        a.seconds + b.seconds,
        a.thirds + b.thirds,
        a.bingos + b.bingos,
        Math.max(a.lastAt, b.lastAt),
        into,
      );
      this.run(`DELETE FROM leaderboard WHERE key = ?`, from);
    });
    return this.entry(into) as LeaderboardEntry;
  }

  /** Clears all entries. Idempotency records stay, so a late report of an old bingo does not come back. */
  resetLeaderboard(): void {
    this.ensure();
    this.run(`DELETE FROM leaderboard`);
  }
}
