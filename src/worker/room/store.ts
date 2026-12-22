// Typed, synchronous access to the RoomDO's SQLite database.
import type { CardSize, FeedEvent, Line, PlayerId, RoomPhase, RoomSettings, TermId } from "../../shared/model";
import { SCHEMA_STATEMENTS } from "./schema";

export interface RoomRecord {
  code: string;
  createdAt: number;
  lastActivityAt: number;
  phase: RoomPhase;
  hostId: PlayerId;
  settings: RoomSettings;
  currentRound: number; // 0 = lobby
  seq: number; // last assigned broadcast sequence number
  locked: boolean; // M2
  schemaVersion: number;
  ttlMs?: number; // inactivity TTL (GlobalDefaults.roomTtlHours at creation); missing → ROOM_TTL_MS
  listedAt?: number; // last directory report to the hall (epoch ms)
}

export type PlayerStatus = "active" | "kicked" | "left";

export interface PlayerRow {
  id: PlayerId;
  name: string;
  nameKey: string;
  color: string;
  emoji: string | null;
  joinedAt: number;
  lastSeenAt: number;
  status: PlayerStatus;
  online: boolean;
}

export interface TermRow {
  id: TermId;
  text: string;
  key: string;
  source: "default" | "custom";
  enabled: boolean;
  addedBy: PlayerId | null;
}

export interface RoundRow {
  no: number;
  startedAt: number;
  endedAt: number | null;
  cardSize: CardSize;
  freeCenter: boolean; // effective
  pool: TermId[];
}

export interface CardRow {
  roundNo: number;
  playerId: PlayerId;
  seed: string;
  cells: (TermId | null)[];
  marks: number;
  bingoAt: number | null;
  place: number | null;
  line: Line | null;
}

type Row = Record<string, SqlStorageValue>;

const num = (v: SqlStorageValue | undefined): number => Number(v ?? 0);
const str = (v: SqlStorageValue | undefined): string => String(v ?? "");
const strOrNull = (v: SqlStorageValue | undefined): string | null => (v === null || v === undefined ? null : String(v));
const numOrNull = (v: SqlStorageValue | undefined): number | null => (v === null || v === undefined ? null : Number(v));

function toPlayer(r: Row): PlayerRow {
  return {
    id: str(r.id),
    name: str(r.name),
    nameKey: str(r.name_key),
    color: str(r.color),
    emoji: strOrNull(r.emoji),
    joinedAt: num(r.joined_at),
    lastSeenAt: num(r.last_seen_at),
    status: str(r.status) as PlayerStatus,
    online: num(r.online) === 1,
  };
}

function toTerm(r: Row): TermRow {
  return {
    id: str(r.id),
    text: str(r.text),
    key: str(r.key),
    source: str(r.source) as TermRow["source"],
    enabled: num(r.enabled) === 1,
    addedBy: strOrNull(r.added_by),
  };
}

function toRound(r: Row): RoundRow {
  return {
    no: num(r.no),
    startedAt: num(r.started_at),
    endedAt: numOrNull(r.ended_at),
    cardSize: num(r.card_size) as CardSize,
    freeCenter: num(r.free_center) === 1,
    pool: JSON.parse(str(r.pool_json)) as TermId[],
  };
}

function toCard(r: Row): CardRow {
  const line = strOrNull(r.line_json);
  return {
    roundNo: num(r.round_no),
    playerId: str(r.player_id),
    seed: str(r.seed),
    cells: JSON.parse(str(r.cells_json)) as (TermId | null)[],
    marks: num(r.marks),
    bingoAt: numOrNull(r.bingo_at),
    place: numOrNull(r.place),
    line: line ? (JSON.parse(line) as Line) : null,
  };
}

export class RoomStore {
  constructor(private readonly sql: SqlStorage) {}

  private all(query: string, ...bindings: unknown[]): Row[] {
    return this.sql.exec<Row>(query, ...bindings).toArray();
  }

  private first(query: string, ...bindings: unknown[]): Row | null {
    return this.all(query, ...bindings)[0] ?? null;
  }

  private run(query: string, ...bindings: unknown[]): void {
    this.sql.exec(query, ...bindings);
  }

  // ---------- schema & room ----------

  /** Read-only existence check (sqlite_master), never creates anything. */
  hasSchema(): boolean {
    return this.first(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'`) !== null;
  }

  createSchema(): void {
    for (const stmt of SCHEMA_STATEMENTS) this.run(stmt);
  }

  readRoom(): RoomRecord | null {
    const row = this.first(`SELECT value FROM meta WHERE key = 'room'`);
    return row ? (JSON.parse(str(row.value)) as RoomRecord) : null;
  }

  writeRoom(room: RoomRecord): void {
    this.run(`INSERT OR REPLACE INTO meta (key, value) VALUES ('room', ?)`, JSON.stringify(room));
  }

  // ---------- players ----------

  getPlayer(id: PlayerId): PlayerRow | null {
    const r = this.first(`SELECT * FROM players WHERE id = ?`, id);
    return r ? toPlayer(r) : null;
  }

  getPlayerByTokenHash(hash: string): PlayerRow | null {
    const r = this.first(`SELECT * FROM players WHERE token_hash = ?`, hash);
    return r ? toPlayer(r) : null;
  }

  /** Active players in join order. */
  activePlayers(): PlayerRow[] {
    return this.all(`SELECT * FROM players WHERE status = 'active' ORDER BY joined_at, rowid`).map(toPlayer);
  }

  countActivePlayers(): number {
    return num(this.first(`SELECT COUNT(*) AS n FROM players WHERE status = 'active'`)?.n);
  }

  /** True if an active player other than `exceptId` uses this name key. */
  isNameKeyTaken(key: string, exceptId?: PlayerId): boolean {
    return (
      this.first(`SELECT id FROM players WHERE status = 'active' AND name_key = ? AND id != ?`, key, exceptId ?? "") !==
      null
    );
  }

  colorUsage(): Map<string, number> {
    const usage = new Map<string, number>();
    for (const r of this.all(`SELECT color, COUNT(*) AS n FROM players WHERE status = 'active' GROUP BY color`)) {
      usage.set(str(r.color), num(r.n));
    }
    return usage;
  }

  insertPlayer(p: PlayerRow, tokenHash: string): void {
    this.run(
      `INSERT INTO players (id, token_hash, name, name_key, color, emoji, joined_at, last_seen_at, status, online)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      p.id,
      tokenHash,
      p.name,
      p.nameKey,
      p.color,
      p.emoji,
      p.joinedAt,
      p.lastSeenAt,
      p.status,
      p.online ? 1 : 0,
    );
  }

  renamePlayer(id: PlayerId, name: string, nameKey: string): void {
    this.run(`UPDATE players SET name = ?, name_key = ? WHERE id = ?`, name, nameKey, id);
  }

  setAvatar(id: PlayerId, color: string, emoji: string | null): void {
    this.run(`UPDATE players SET color = ?, emoji = ? WHERE id = ?`, color, emoji, id);
  }

  setStatus(id: PlayerId, status: PlayerStatus, now: number): void {
    this.run(`UPDATE players SET status = ?, online = 0, last_seen_at = ? WHERE id = ?`, status, now, id);
  }

  setOnline(id: PlayerId, online: boolean, now: number): void {
    this.run(`UPDATE players SET online = ?, last_seen_at = ? WHERE id = ?`, online ? 1 : 0, now, id);
  }

  // ---------- terms ----------

  /** All terms in insertion order (defaults first, then custom terms as added). */
  terms(): TermRow[] {
    return this.all(`SELECT * FROM terms ORDER BY rowid`).map(toTerm);
  }

  insertTerm(t: TermRow): void {
    this.run(
      `INSERT INTO terms (id, text, key, source, enabled, added_by) VALUES (?, ?, ?, ?, ?, ?)`,
      t.id,
      t.text,
      t.key,
      t.source,
      t.enabled ? 1 : 0,
      t.addedBy,
    );
  }

  setTermEnabled(id: TermId, enabled: boolean): void {
    this.run(`UPDATE terms SET enabled = ? WHERE id = ?`, enabled ? 1 : 0, id);
  }

  // ---------- rounds & cards ----------

  getRound(no: number): RoundRow | null {
    const r = this.first(`SELECT * FROM rounds WHERE no = ?`, no);
    return r ? toRound(r) : null;
  }

  insertRound(r: RoundRow): void {
    this.run(
      `INSERT INTO rounds (no, started_at, ended_at, card_size, free_center, pool_json) VALUES (?, ?, ?, ?, ?, ?)`,
      r.no,
      r.startedAt,
      r.endedAt,
      r.cardSize,
      r.freeCenter ? 1 : 0,
      JSON.stringify(r.pool),
    );
  }

  endRound(no: number, now: number): void {
    this.run(`UPDATE rounds SET ended_at = ? WHERE no = ? AND ended_at IS NULL`, now, no);
  }

  getCard(roundNo: number, playerId: PlayerId): CardRow | null {
    const r = this.first(`SELECT * FROM cards WHERE round_no = ? AND player_id = ?`, roundNo, playerId);
    return r ? toCard(r) : null;
  }

  cards(roundNo: number): CardRow[] {
    return this.all(`SELECT * FROM cards WHERE round_no = ?`, roundNo).map(toCard);
  }

  /** Cards with a bingo, ordered by place. */
  winningCards(roundNo: number): CardRow[] {
    return this.all(`SELECT * FROM cards WHERE round_no = ? AND place IS NOT NULL ORDER BY place`, roundNo).map(toCard);
  }

  /** Players with a card in this round (incl. players who left or were kicked since). */
  countCards(roundNo: number): number {
    return num(this.first(`SELECT COUNT(*) AS n FROM cards WHERE round_no = ?`, roundNo)?.n);
  }

  countWinners(roundNo: number): number {
    return num(this.first(`SELECT COUNT(*) AS n FROM cards WHERE round_no = ? AND place IS NOT NULL`, roundNo)?.n);
  }

  insertCard(c: CardRow): void {
    this.run(
      `INSERT INTO cards (round_no, player_id, seed, cells_json, marks, bingo_at, place, line_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      c.roundNo,
      c.playerId,
      c.seed,
      JSON.stringify(c.cells),
      c.marks,
      c.bingoAt,
      c.place,
      c.line ? JSON.stringify(c.line) : null,
    );
  }

  setMarks(roundNo: number, playerId: PlayerId, marks: number): void {
    this.run(`UPDATE cards SET marks = ? WHERE round_no = ? AND player_id = ?`, marks, roundNo, playerId);
  }

  setBingo(roundNo: number, playerId: PlayerId, at: number, place: number, line: Line): void {
    this.run(
      `UPDATE cards SET bingo_at = ?, place = ?, line_json = ? WHERE round_no = ? AND player_id = ?`,
      at,
      place,
      JSON.stringify(line),
      roundNo,
      playerId,
    );
  }

  // ---------- events (feed ring buffer) ----------

  insertEvent(ev: FeedEvent, playerId: PlayerId | null, cell: number | null): void {
    this.run(
      `INSERT INTO events (seq, round_no, ts, type, player_id, cell, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ev.seq,
      ev.round,
      ev.ts,
      ev.type,
      playerId,
      cell,
      JSON.stringify(ev),
    );
  }

  countEvents(): number {
    return num(this.first(`SELECT COUNT(*) AS n FROM events`)?.n);
  }

  /** Keeps only the newest `keep` events. */
  pruneEvents(keep: number): void {
    this.run(`DELETE FROM events WHERE seq <= (SELECT seq FROM events ORDER BY seq DESC LIMIT 1 OFFSET ?)`, keep);
  }

  /** Newest `limit` events, oldest first. */
  recentEvents(limit: number): FeedEvent[] {
    return this.all(`SELECT payload_json FROM events ORDER BY seq DESC LIMIT ?`, limit)
      .map((r) => JSON.parse(str(r.payload_json)) as FeedEvent)
      .reverse();
  }

  /** seq of the latest "marked" event for this cell, if still in the buffer. */
  lastMarkedSeq(playerId: PlayerId, roundNo: number, cell: number): number | null {
    const r = this.first(
      `SELECT seq FROM events WHERE type = 'marked' AND player_id = ? AND round_no = ? AND cell = ? ORDER BY seq DESC LIMIT 1`,
      playerId,
      roundNo,
      cell,
    );
    return r ? num(r.seq) : null;
  }
}
