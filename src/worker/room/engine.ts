// Room logic behind RoomDO: state, transactions, presence, alarm, snapshots. Message handlers live in handlers.ts.
//
// Processing rule (docs/PLAN.md §5.6): validate → write SQLite (one transactionSync) → seq++ → broadcast → ack.
// Outgoing messages are collected in an Outbox and only delivered after the transaction committed.
// The only `await`s in a handler happen before any state is read (token hashing) or after delivery (alarm).
import type {
  AdminRoomResponse,
  CreateRoomRequest,
  JoinRequest,
  JoinResponse,
  RoomInfoResponse,
} from "../../shared/api";
import { cardSignature, generateCard, hasFreeCenter } from "../../shared/card";
import { AVATAR_COLOR_IDS, AVATAR_EMOJIS } from "../../shared/data/avatars";
import { ACTIVE_DEFAULT_TERMS } from "../../shared/data/default-terms.de";
import type {
  FeedEvent,
  FeedEventType,
  PlayerId,
  PlayerSummary,
  RoomSettings,
  TermId,
  Winner,
} from "../../shared/model";
import { graphemeCount, hasZalgo, sanitizeText, uniqueName, validateName } from "../../shared/names";
import {
  CLOSE_CODES,
  type ErrorCode,
  FEED_LIMIT_CLIENT,
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  type ServerMessage,
  type WelcomeMessage,
} from "../../shared/protocol";
import { parseClientMessage } from "../../shared/protocol.schema";
import { randomSeed, seedToHex } from "../../shared/random";
import {
  duplicateTermMessage,
  MAX_CUSTOM_TERMS,
  MAX_POOL_TERMS,
  minPoolSize,
  normalizeTerm,
  poolTooSmallMessage,
  validateTerm,
} from "../../shared/terms";
import { hashToken, newConnId, newPlayerId, newTermId, newToken } from "../crypto";
import { AppError, ERROR_MESSAGES } from "../errors";
import { type BingoReport, type HallReporter, type ListingReport, NO_REPORTER } from "../hall/types";
import type { RpcResult } from "../rpc";
import {
  ACTIVITY_WRITE_INTERVAL_MS,
  DEFAULT_MAX_PLAYERS,
  FEED_BUFFER,
  HOST_GRACE_MS,
  MAX_PENDING_SOCKETS,
  MAX_SOCKETS_PER_PLAYER,
  PENDING_TIMEOUT_MS,
  PRESENCE_CHECK_THROTTLE_MS,
  ROOM_MAX_AGE_MS,
  SCHEMA_VERSION,
  SEEN_UPDATE_MS,
  STALE_SOCKET_MS,
  SWEEP_IDLE_CUTOFF_MS,
  SWEEP_INTERVAL_MS,
  TITLE_MAX_LENGTH,
} from "./constants";
import { handleMessage, removePlayer } from "./handlers";
import { SocketLimiter } from "./limiter";
import { closeSocket, getAttachment, isOpen, Outbox, type SocketAttachment, sendJson, setAttachment } from "./sockets";
import { type CardRow, type PlayerRow, type RoomRecord, RoomStore, type RoundRow, type TermRow } from "./store";
import {
  cardView,
  listingOf,
  playerSummary,
  progressOf,
  roomView,
  roundView,
  termView,
  ttlOf,
  winnerOf,
} from "./views";

export type { RpcResult };

export interface CreateRoomInput extends CreateRoomRequest {
  code: string;
  /** Enabled global default terms in display order (from the hall). Missing → the bundled list. */
  globalTerms?: { id: TermId; text: string }[];
  /** GlobalDefaults.maxPlayers: used when the request has no maxPlayers. */
  defaultMaxPlayers?: number;
  /** Inactivity TTL of this room (GlobalDefaults.roomTtlHours). Missing → 24 h. */
  ttlMs?: number;
}

export interface CreateRoomOutput {
  playerId: PlayerId;
  token: string;
  name: string;
}

type FeedData<K extends FeedEventType> = Omit<Extract<FeedEvent, { type: K }>, "seq" | "ts" | "round" | "type">;

class ConflictError extends Error {}

/** UTF-8 size check without encoding short strings (≤ 3 bytes per UTF-16 unit). */
const MAX_QUEUED_DURING_HELLO = 20;

const tooLarge = (s: string): boolean =>
  s.length > MAX_MESSAGE_BYTES ||
  (s.length > MAX_MESSAGE_BYTES / 3 && new TextEncoder().encode(s).length > MAX_MESSAGE_BYTES);

export class RoomEngine {
  readonly store: RoomStore;
  readonly limiter = new SocketLimiter();
  private room: RoomRecord | null | undefined = undefined; // undefined = not loaded yet
  private termCache: Map<TermId, TermRow> | null = null;
  private eventCount: number | null = null;
  private persistedActivityAt = 0;
  private lastPresenceCheck = 0;
  private alarmDirty = false;
  /** Messages that arrive while a socket's `hello` is still being verified (token hashing is async). */
  private readonly helloQueue = new Map<string, (string | ArrayBuffer)[]>();
  /** Directory listing changed in the current transaction → report to the hall after commit. */
  private listingDirty = false;
  private lastListingAt = 0;
  private pendingBingos: BingoReport[] = [];

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly hall: HallReporter = NO_REPORTER,
  ) {
    this.store = new RoomStore(ctx.storage.sql);
  }

  // =====================================================================================================
  // State
  // =====================================================================================================

  /** Room record or null if this object holds no room. Read-only: never creates storage. */
  load(): RoomRecord | null {
    if (this.room === undefined) {
      this.room = this.store.hasSchema() ? this.store.readRoom() : null;
      if (this.room) {
        this.persistedActivityAt = this.room.lastActivityAt;
        // Survives hibernation, so a woken room does not re-report on its first message.
        this.lastListingAt = Math.max(this.lastListingAt, this.room.listedAt ?? 0);
      }
    }
    return this.room;
  }

  /** Drops all in-memory caches; the next access reloads from SQLite. */
  invalidate(): void {
    this.room = undefined;
    this.termCache = null;
    this.eventCount = null;
  }

  requireRoom(): RoomRecord {
    const room = this.load();
    if (!room) throw new AppError("not_found");
    return room;
  }

  private saveRoom(): void {
    const room = this.requireRoom();
    this.store.writeRoom(room);
    this.persistedActivityAt = room.lastActivityAt;
  }

  /** Next broadcast sequence number (persisted together with the room record). */
  nextSeq(): number {
    const room = this.requireRoom();
    room.seq += 1;
    this.saveRoom();
    return room.seq;
  }

  /** Marks activity. Persisted with the next seq write, or on its own at most every 5 minutes. */
  touch(now: number): void {
    const room = this.requireRoom();
    if (now - room.lastActivityAt >= SWEEP_IDLE_CUTOFF_MS) this.alarmDirty = true; // restart presence sweeps
    room.lastActivityAt = Math.max(room.lastActivityAt, now);
    if (room.lastActivityAt - this.persistedActivityAt >= ACTIVITY_WRITE_INTERVAL_MS) this.saveRoom();
    // Keep the directory entry fresh so active rooms never look stale (at most every 5 minutes).
    if (now - this.lastListingAt >= ACTIVITY_WRITE_INTERVAL_MS) this.listingDirty = true;
  }

  terms(): Map<TermId, TermRow> {
    if (!this.termCache) this.termCache = new Map(this.store.terms().map((t) => [t.id, t]));
    return this.termCache;
  }

  invalidateTerms(): void {
    this.termCache = null;
  }

  enabledTermIds(): TermId[] {
    return [...this.terms().values()].filter((t) => t.enabled).map((t) => t.id);
  }

  termCount(): number {
    return this.enabledTermIds().length;
  }

  /**
   * Runs `fn` inside one SQLite transaction, then delivers its outgoing messages.
   * On an exception everything is rolled back and in-memory caches are dropped.
   */
  run<T>(fn: (out: Outbox) => T): { result: T; out: Outbox } {
    const out = new Outbox();
    let result: T;
    try {
      result = this.ctx.storage.transactionSync(() => fn(out));
    } catch (e) {
      this.invalidate();
      this.listingDirty = false;
      this.pendingBingos = [];
      throw e;
    }
    this.deliver(out);
    this.flushHall();
    return { result, out };
  }

  // =====================================================================================================
  // Hall reports (room directory, leaderboard). Only sent after commit; fire-and-forget.
  // =====================================================================================================

  /** Something shown in the room directory changed (players, host, phase/round, settings). */
  markListingDirty(): void {
    this.listingDirty = true;
  }

  queueBingo(report: BingoReport): void {
    this.pendingBingos.push(report);
  }

  /** Directory entry of this room as of now. */
  listing(updatedAt: number): ListingReport {
    const room = this.requireRoom();
    const hostName = this.store.getPlayer(room.hostId)?.name ?? "?";
    return { ...listingOf(room, hostName, this.store.countActivePlayers(), updatedAt), ttlMs: ttlOf(room) };
  }

  private flushHall(): void {
    const bingos = this.pendingBingos;
    const dirty = this.listingDirty;
    this.pendingBingos = [];
    this.listingDirty = false;
    try {
      const room = dirty ? this.load() : null;
      if (room) {
        const now = Date.now();
        this.lastListingAt = now;
        room.listedAt = now; // persisted with the next room write (every event, or touch() every 5 min)
        this.hall.upsertRoom(this.listing(now));
      }
      for (const b of bingos) this.hall.reportBingo(b);
    } catch (e) {
      console.error("[hall] report failed", e);
    }
  }

  /** Appends a feed event (own seq) to the ring buffer and returns it. */
  emit<K extends FeedEventType>(
    type: K,
    data: FeedData<K>,
    now: number,
    cell: number | null = null,
  ): Extract<FeedEvent, { type: K }> {
    const room = this.requireRoom();
    const seq = this.nextSeq();
    const ev = {
      type,
      ...data,
      seq,
      ts: now,
      round: room.currentRound > 0 ? room.currentRound : null,
    } as unknown as Extract<FeedEvent, { type: K }>;
    const playerId = "playerId" in data ? (data.playerId as PlayerId) : null;
    this.store.insertEvent(ev, playerId, cell);
    this.eventCount = (this.eventCount ?? this.store.countEvents() - 1) + 1;
    if (this.eventCount > FEED_BUFFER) {
      this.store.pruneEvents(FEED_BUFFER);
      this.eventCount = FEED_BUFFER;
    }
    return ev;
  }

  // =====================================================================================================
  // Views
  // =====================================================================================================

  currentRound(): RoundRow | null {
    const room = this.requireRoom();
    return room.currentRound > 0 ? this.store.getRound(room.currentRound) : null;
  }

  summaries(round: RoundRow | null = this.currentRound()): PlayerSummary[] {
    const room = this.requireRoom();
    const cards = new Map<PlayerId, CardRow>();
    if (round) for (const c of this.store.cards(round.no)) cards.set(c.playerId, c);
    return this.store.activePlayers().map((p) => {
      const card = cards.get(p.id);
      return playerSummary(p, room.hostId, card && round ? progressOf(card, round) : null);
    });
  }

  summaryOf(p: PlayerRow): PlayerSummary {
    const room = this.requireRoom();
    const round = this.currentRound();
    const card = round ? this.store.getCard(round.no, p.id) : null;
    return playerSummary(p, room.hostId, card && round ? progressOf(card, round) : null);
  }

  winners(round: RoundRow): Winner[] {
    const out: Winner[] = [];
    for (const card of this.store.winningCards(round.no)) {
      const w = winnerOf(card, round, this.store.getPlayer(card.playerId)?.name ?? "?");
      if (w) out.push(w);
    }
    return out;
  }

  welcome(playerId: PlayerId): WelcomeMessage {
    const room = this.requireRoom();
    const round = this.currentRound();
    const card = round ? this.store.getCard(round.no, playerId) : null;
    const isHost = room.hostId === playerId;
    const msg: WelcomeMessage = {
      t: "welcome",
      seq: room.seq,
      you: { playerId, isHost },
      room: roomView(room, this.termCount()),
      round: round ? roundView(round, this.winners(round)) : null,
      card: card ? cardView(card, this.terms()) : null,
      players: this.summaries(round),
      feed: this.store.recentEvents(FEED_LIMIT_CLIENT),
    };
    if (isHost) msg.terms = [...this.terms().values()].map(termView);
    return msg;
  }

  /** `room` message; the host's sockets additionally get the full term list. */
  broadcastRoom(out: Outbox, seq: number, ev?: FeedEvent): void {
    const room = this.requireRoom();
    const view = roomView(room, this.termCount());
    const hostId = room.hostId;
    const terms = [...this.terms().values()].map(termView);
    out.each(
      (pid): ServerMessage => ({
        t: "room",
        seq,
        room: view,
        ...(pid === hostId ? { terms } : {}),
        ...(ev ? { ev } : {}),
      }),
    );
  }

  // =====================================================================================================
  // Validation helpers
  // =====================================================================================================

  checkColor(color: string): string {
    if (!AVATAR_COLOR_IDS.includes(color)) throw new AppError("bad_request", "Diese Farbe gibt es nicht.");
    return color;
  }

  /** Accepts list emoji with or without variation selector; returns the list's spelling. */
  checkEmoji(emoji: string | null): string | null {
    if (emoji === null) return null;
    const bare = (s: string) => s.replace(/[\uFE0E\uFE0F]/g, "");
    const found = AVATAR_EMOJIS.find((e) => e === emoji || bare(e) === bare(emoji));
    if (!found) throw new AppError("bad_request", "Dieses Emoji steht nicht zur Auswahl.");
    return found;
  }

  normalizeTitle(raw: string | null | undefined): string | null {
    if (raw === null || raw === undefined) return null;
    const title = sanitizeText(raw);
    if (title.length === 0) return null;
    if (graphemeCount(title) > TITLE_MAX_LENGTH) {
      throw new AppError("bad_request", `Der Titel darf höchstens ${TITLE_MAX_LENGTH} Zeichen haben.`);
    }
    if (hasZalgo(title)) throw new AppError("bad_request", "Der Titel hat zu viele Akzente auf einem Zeichen.");
    return title;
  }

  /** Throws pool_too_small if the enabled pool cannot fill one card. */
  checkPool(size: RoomSettings["cardSize"], freeCenter: boolean, enabled: number): void {
    if (enabled < minPoolSize(size, freeCenter))
      throw new AppError("pool_too_small", poolTooSmallMessage(size, freeCenter, enabled));
  }

  leastUsedColor(): string {
    const usage = this.store.colorUsage();
    let best = AVATAR_COLOR_IDS[0] as string;
    let bestCount = Number.POSITIVE_INFINITY;
    for (const id of AVATAR_COLOR_IDS) {
      const n = usage.get(id) ?? 0;
      if (n < bestCount) {
        best = id;
        bestCount = n;
      }
    }
    return best;
  }

  newCustomTermId(): TermId {
    const used = this.room ? this.terms() : new Map();
    for (;;) {
      const id = newTermId();
      if (!used.has(id)) return id;
    }
  }

  // =====================================================================================================
  // Rounds & cards
  // =====================================================================================================

  signatures(roundNo: number): Set<string> {
    return new Set(this.store.cards(roundNo).map((c) => cardSignature(c.cells)));
  }

  /** Deals a fresh card (seeded PRNG, 128-bit crypto seed); re-rolls if it equals another card of the round. */
  dealCard(round: RoundRow, playerId: PlayerId, signatures: Set<string>): CardRow {
    let cells: (TermId | null)[] = [];
    let seed = "";
    for (let attempt = 0; attempt < 10; attempt++) {
      const s = randomSeed();
      cells = generateCard(round.pool, round.cardSize, round.freeCenter, s);
      seed = seedToHex(s);
      if (!signatures.has(cardSignature(cells))) break;
    }
    signatures.add(cardSignature(cells));
    const card: CardRow = {
      roundNo: round.no,
      playerId,
      seed,
      cells,
      marks: 0,
      bingoAt: null,
      place: null,
      line: null,
    };
    this.store.insertCard(card);
    return card;
  }

  /** Ends the running round (if any) and starts the next one with new cards for all active players. */
  startRound(now: number, out: Outbox): void {
    const room = this.requireRoom();
    const size = room.settings.cardSize;
    const free = hasFreeCenter(size, room.settings.freeCenter);
    const pool = this.enabledTermIds();
    this.checkPool(size, free, pool.length);

    if (room.phase === "playing" && room.currentRound > 0) {
      const old = this.store.getRound(room.currentRound);
      this.store.endRound(room.currentRound, now);
      if (old) {
        const winners = this.winners(old);
        const ev = this.emit("roundEnded", { roundNo: old.no }, now);
        out.all({ t: "roundEnded", seq: ev.seq, roundNo: old.no, winners, ev });
      }
    }

    const round: RoundRow = {
      no: room.currentRound + 1,
      startedAt: now,
      endedAt: null,
      cardSize: size,
      freeCenter: free,
      pool,
    };
    this.store.insertRound(round);
    room.phase = "playing";
    room.currentRound = round.no;
    this.listingDirty = true;
    const signatures = new Set<string>();
    for (const p of this.store.activePlayers()) this.dealCard(round, p.id, signatures);

    const ev = this.emit("roundStarted", { roundNo: round.no }, now);
    const view = roomView(room, pool.length);
    const rv = roundView(round, []);
    const players = this.summaries(round);
    const terms = this.terms();
    out.each((pid): ServerMessage => {
      const card = this.store.getCard(round.no, pid);
      return {
        t: "roundStarted",
        seq: ev.seq,
        room: view,
        round: rv,
        card: card ? cardView(card, terms) : null,
        players,
        ev,
      };
    });
  }

  // =====================================================================================================
  // Host
  // =====================================================================================================

  /** Longest-present active player except `excludeId`, preferring online players. */
  pickSuccessor(excludeId: PlayerId, onlineOnly: boolean): PlayerRow | null {
    const candidates = this.store.activePlayers().filter((p) => p.id !== excludeId);
    return candidates.find((p) => p.online) ?? (onlineOnly ? null : (candidates[0] ?? null));
  }

  transferHost(to: PlayerRow, reason: "transfer" | "auto", now: number, out: Outbox): void {
    const room = this.requireRoom();
    if (room.hostId === to.id) return;
    const from = room.hostId;
    room.hostId = to.id;
    const ev = this.emit("hostChanged", { from, to: to.id, toName: to.name, reason }, now);
    this.broadcastRoom(out, ev.seq, ev);
    this.alarmDirty = true;
    this.listingDirty = true;
  }

  /** Host offline for ≥ 90 s (or gone) and someone else online → the longest-present online player becomes host. */
  maybeAutoTransferHost(now: number, out: Outbox): void {
    const room = this.requireRoom();
    const host = this.store.getPlayer(room.hostId);
    if (host && host.status === "active" && (host.online || now - host.lastSeenAt < HOST_GRACE_MS)) return;
    const next = this.pickSuccessor(room.hostId, true);
    if (next) this.transferHost(next, "auto", now, out);
  }

  // =====================================================================================================
  // Sockets & presence
  // =====================================================================================================

  /** Open sockets with their attachments. */
  sockets(): { ws: WebSocket; att: SocketAttachment }[] {
    return this.ctx
      .getWebSockets()
      .filter(isOpen)
      .map((ws) => ({ ws, att: getAttachment(ws) }));
  }

  /**
   * Closes dead sockets (no auto-response pong for 75 s, pending without hello for 30 s), derives who is online
   * and broadcasts `presence` for every change. Throttled unless `force`.
   */
  syncPresence(now: number, out: Outbox, opts: { exclude?: WebSocket; force?: boolean } = {}): void {
    if (!opts.force && now - this.lastPresenceCheck < PRESENCE_CHECK_THROTTLE_MS) return;
    this.lastPresenceCheck = now;
    const live = new Set<PlayerId>();
    for (const { ws, att } of this.sockets()) {
      if (ws === opts.exclude) continue;
      if (att.role === "pending") {
        if (now - att.since > PENDING_TIMEOUT_MS) out.close(ws, CLOSE_CODES.TOKEN_INVALID, "hello timeout");
        continue;
      }
      if (att.role !== "player" || !att.playerId) continue;
      const pong = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
      if (now - Math.max(pong, att.since, att.seenAt ?? 0) > STALE_SOCKET_MS) {
        out.close(ws, 1000, "stale");
        continue;
      }
      live.add(att.playerId);
    }
    for (const p of this.store.activePlayers()) {
      const online = live.has(p.id);
      if (online === p.online) continue;
      this.store.setOnline(p.id, online, now);
      out.all({ t: "presence", seq: this.nextSeq(), playerId: p.id, online });
      this.alarmDirty = true;
    }
  }

  private deliver(out: Outbox): void {
    const authed = () =>
      this.sockets().filter((s): s is { ws: WebSocket; att: SocketAttachment & { playerId: PlayerId } } =>
        Boolean(s.att.role === "player" && s.att.playerId),
      );
    for (const item of out.items) {
      switch (item.kind) {
        case "all": {
          const data = JSON.stringify(item.msg);
          for (const s of authed()) if (s.ws !== item.except && s.ws !== out.skip) trySend(s.ws, data);
          break;
        }
        case "each": {
          const cache = new Map<PlayerId, string>();
          for (const s of authed()) {
            if (s.ws === out.skip) continue;
            let data = cache.get(s.att.playerId);
            if (data === undefined) {
              data = JSON.stringify(item.build(s.att.playerId));
              cache.set(s.att.playerId, data);
            }
            trySend(s.ws, data);
          }
          break;
        }
        case "ws":
          if (isOpen(item.ws)) sendJson(item.ws, typeof item.msg === "function" ? item.msg() : item.msg);
          break;
        case "close":
          closeSocket(item.ws, item.code, item.reason);
          break;
        case "closePlayer":
          for (const s of authed()) if (s.att.playerId === item.playerId) closeSocket(s.ws, item.code, item.reason);
          break;
      }
    }
  }

  // =====================================================================================================
  // Alarm (single, multiplexed: TTL, host check, presence sweep)
  // =====================================================================================================

  nextAlarmAt(now: number): number {
    const room = this.requireRoom();
    let next = Math.min(room.lastActivityAt + ttlOf(room), room.createdAt + ROOM_MAX_AGE_MS);
    const players = this.store.activePlayers();
    const host = players.find((p) => p.id === room.hostId);
    const othersOnline = players.some((p) => p.id !== room.hostId && p.online);
    if (othersOnline && !host?.online) next = Math.min(next, (host?.lastSeenAt ?? now) + HOST_GRACE_MS + 250);
    if (this.ctx.getWebSockets().length > 0 && now - room.lastActivityAt < SWEEP_IDLE_CUTOFF_MS) {
      next = Math.min(next, now + SWEEP_INTERVAL_MS);
    }
    return Math.max(next, now + 1000);
  }

  /** Moves the alarm earlier if needed (never later; a too-early alarm simply reschedules itself). */
  async scheduleAlarm(now: number): Promise<void> {
    this.alarmDirty = false;
    if (!this.load()) return;
    const next = this.nextAlarmAt(now);
    const current = await this.ctx.storage.getAlarm();
    if (current === null || next < current) await this.ctx.storage.setAlarm(next);
  }

  async onAlarm(): Promise<void> {
    this.invalidate(); // alarms are rare: always work on the persisted state
    const room = this.load();
    if (!room) return;
    const now = Date.now();
    if (now >= room.lastActivityAt + ttlOf(room) || now >= room.createdAt + ROOM_MAX_AGE_MS) {
      await this.destroy(CLOSE_CODES.ROOM_GONE, "room expired");
      return;
    }
    this.run((out) => {
      this.syncPresence(now, out, { force: true });
      this.maybeAutoTransferHost(now, out);
    });
    this.alarmDirty = false;
    await this.ctx.storage.setAlarm(this.nextAlarmAt(now));
  }

  /** Closes every socket, deletes all storage (incl. the alarm) and removes the room from the directory. */
  async destroy(code: number, reason: string): Promise<void> {
    const roomCode = this.load()?.code ?? null;
    for (const ws of this.ctx.getWebSockets()) closeSocket(ws, code, reason);
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.room = null;
    this.termCache = null;
    this.eventCount = null;
    this.limiter.clear();
    this.listingDirty = false;
    this.pendingBingos = [];
    if (roomCode) {
      try {
        this.hall.removeRoom(roomCode);
      } catch (e) {
        console.error("[hall] remove report failed", e);
      }
    }
  }

  // =====================================================================================================
  // RPC: createRoom / getInfo / addPlayer
  // =====================================================================================================

  private async rpc<T>(fn: () => T | Promise<T>): Promise<RpcResult<T>> {
    try {
      return { ok: true, value: await fn() };
    } catch (e) {
      if (e instanceof ConflictError) return { ok: false, error: "conflict", message: "Raum existiert bereits." };
      if (e instanceof AppError) return { ok: false, error: e.code, message: e.message };
      throw e;
    }
  }

  async createRoom(input: CreateRoomInput): Promise<RpcResult<CreateRoomOutput>> {
    const token = newToken();
    const tokenHash = await hashToken(token);
    return this.rpc(async () => {
      const now = Date.now();
      this.invalidate();
      if (this.load()) throw new ConflictError();

      // Validate everything before the first write.
      const name = validateName(input.host.name);
      if (!name.ok) throw new AppError("name_invalid", name.message);
      const color = this.checkColor(input.host.color ?? (AVATAR_COLOR_IDS[0] as string));
      const emoji = this.checkEmoji(input.host.emoji ?? null);
      const settings: RoomSettings = {
        title: this.normalizeTitle(input.settings.title),
        cardSize: input.settings.cardSize,
        freeCenter: input.settings.freeCenter,
        maxPlayers: input.settings.maxPlayers ?? input.defaultMaxPlayers ?? DEFAULT_MAX_PLAYERS,
      };
      const hostId = newPlayerId();
      const terms = this.initialTerms(input.terms, input.globalTerms ?? ACTIVE_DEFAULT_TERMS, hostId, settings);

      this.run(() => {
        this.store.createSchema();
        for (const t of terms) this.store.insertTerm(t);
        this.store.insertPlayer(
          {
            id: hostId,
            name: name.name,
            nameKey: name.key,
            color,
            emoji,
            joinedAt: now,
            lastSeenAt: now,
            status: "active",
            online: false,
          },
          tokenHash,
        );
        this.room = {
          code: input.code,
          createdAt: now,
          lastActivityAt: now,
          phase: "lobby",
          hostId,
          settings,
          currentRound: 0,
          seq: 0,
          locked: false,
          schemaVersion: SCHEMA_VERSION,
          ...(input.ttlMs !== undefined && input.ttlMs > 0 ? { ttlMs: input.ttlMs } : {}),
        };
        this.saveRoom();
        this.listingDirty = true;
      });
      await this.scheduleAlarm(now);
      return { playerId: hostId, token, name: name.name };
    });
  }

  /**
   * Room pool = the enabled global terms (host-deselected ones stored disabled) + the host's own terms.
   * `disabledDefaults` ids that are not in the global list are ignored: the admin may have deleted or disabled a
   * term after the client loaded /api/config, and leaving it out is exactly what the host wanted anyway.
   */
  private initialTerms(
    input: CreateRoomRequest["terms"],
    globalTerms: readonly { id: TermId; text: string }[],
    hostId: PlayerId,
    settings: RoomSettings,
  ): TermRow[] {
    const disabled = new Set(input.disabledDefaults);
    const rows: TermRow[] = [];
    const keys = new Set<string>();
    for (const d of globalTerms) {
      const check = validateTerm(d.text);
      if (!check.ok || keys.has(check.key)) continue; // the hall keeps them valid and distinct
      keys.add(check.key);
      // Trusted text from the hall / bundled list, stored verbatim (NFKC would turn "…" into "...").
      rows.push({
        id: d.id,
        text: d.text,
        key: check.key,
        source: "default",
        enabled: !disabled.has(d.id),
        addedBy: null,
      });
    }
    const custom = input.custom.filter((raw) => normalizeTerm(raw).length > 0);
    if (custom.length > MAX_CUSTOM_TERMS) {
      throw new AppError("terms_invalid", `Höchstens ${MAX_CUSTOM_TERMS} eigene Begriffe pro Raum.`);
    }
    const ids = new Set<string>();
    for (const raw of custom) {
      const check = validateTerm(raw);
      if (!check.ok) throw new AppError("terms_invalid", check.message);
      if (keys.has(check.key)) throw new AppError("terms_invalid", duplicateTermMessage(check.text));
      keys.add(check.key);
      let id = newTermId();
      while (ids.has(id)) id = newTermId();
      ids.add(id);
      rows.push({ id, text: check.text, key: check.key, source: "custom", enabled: true, addedBy: hostId });
    }
    const enabled = rows.filter((t) => t.enabled).length;
    if (enabled > MAX_POOL_TERMS) throw new AppError("terms_invalid", `Höchstens ${MAX_POOL_TERMS} aktive Begriffe.`);
    this.checkPool(settings.cardSize, hasFreeCenter(settings.cardSize, settings.freeCenter), enabled);
    return rows;
  }

  getInfo(): RoomInfoResponse | null {
    const room = this.load();
    if (!room) return null;
    return {
      code: room.code,
      title: room.settings.title,
      phase: room.phase,
      playerCount: this.store.countActivePlayers(),
      maxPlayers: room.settings.maxPlayers,
      cardSize: room.settings.cardSize,
    };
  }

  async addPlayer(input: JoinRequest): Promise<RpcResult<JoinResponse>> {
    const token = newToken();
    const tokenHash = await hashToken(token);
    return this.rpc(() => {
      const now = Date.now();
      if (!this.load()) throw new AppError("not_found");
      const name = validateName(input.name);
      if (!name.ok) throw new AppError("name_invalid", name.message);
      const emoji = this.checkEmoji(input.emoji ?? null);
      if (input.color !== undefined) this.checkColor(input.color);

      const { result } = this.run((out) => {
        const room = this.requireRoom();
        if (this.store.countActivePlayers() >= room.settings.maxPlayers) throw new AppError("room_full");
        const unique = uniqueName(name.name, (key) => this.store.isNameKeyTaken(key));
        const player: PlayerRow = {
          id: newPlayerId(),
          name: unique.name,
          nameKey: unique.key,
          color: input.color ?? this.leastUsedColor(),
          emoji,
          joinedAt: now,
          lastSeenAt: now,
          status: "active",
          online: false,
        };
        this.store.insertPlayer(player, tokenHash);
        this.touch(now);
        this.listingDirty = true;
        const round = this.currentRound();
        if (round) this.dealCard(round, player.id, this.signatures(round.no)); // late joiners play immediately
        const ev = this.emit("joined", { playerId: player.id, name: player.name }, now);
        out.all({ t: "player", seq: ev.seq, player: this.summaryOf(player), ev });
        const host = this.store.getPlayer(room.hostId);
        if (host?.status !== "active") this.transferHost(player, "auto", now, out);
        return { playerId: player.id, token, name: player.name, nameAdjusted: unique.adjusted };
      });
      return result;
    });
  }

  // =====================================================================================================
  // RPC: admin (the worker checked the admin token)
  // =====================================================================================================

  adminInfo(): AdminRoomResponse | null {
    const room = this.load();
    if (!room) return null;
    const { ttlMs: _ttl, ...listing } = this.listing(room.lastActivityAt);
    return {
      room: listing,
      players: this.store
        .activePlayers()
        .map((p) => ({ id: p.id, name: p.name, isHost: p.id === room.hostId, online: p.online })),
    };
  }

  /** Same effects as host:kick (feed event, 4003 for the target's sockets, host succession). */
  async adminKick(playerId: PlayerId): Promise<RpcResult<null>> {
    const now = Date.now();
    const res = await this.rpc(() => {
      this.run((out) => {
        this.requireRoom();
        const target = this.store.getPlayer(playerId);
        if (target?.status !== "active") throw new AppError("bad_request", "Diese Person ist nicht (mehr) im Raum.");
        removePlayer(this, target, "kicked", now, out);
        out.closePlayer(target.id, CLOSE_CODES.KICKED, "kicked");
      });
      return null;
    });
    if (this.alarmDirty && this.load()) await this.scheduleAlarm(now);
    return res;
  }

  /** Same as host:close: sockets get 4004, storage is deleted, the directory entry removed. False if unknown. */
  async adminClose(): Promise<boolean> {
    if (!this.load()) return false;
    await this.destroy(CLOSE_CODES.ROOM_GONE, "room closed");
    return true;
  }

  // =====================================================================================================
  // WebSocket lifecycle
  // =====================================================================================================

  async acceptSocket(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return Response.json({ error: "bad_request", message: "WebSocket-Upgrade erwartet." }, { status: 426 });
    }
    if (!this.load()) return Response.json({ error: "not_found", message: ERROR_MESSAGES.not_found }, { status: 404 });
    const now = Date.now();
    const pending = this.sockets()
      .filter((s) => s.att.role === "pending")
      .sort((a, b) => a.att.since - b.att.since);
    while (pending.length >= MAX_PENDING_SOCKETS) {
      const oldest = pending.shift();
      if (oldest) closeSocket(oldest.ws, CLOSE_CODES.POLICY, "too many pending sockets");
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    setAttachment(server, { connId: newConnId(), playerId: null, role: "pending", since: now });
    await this.scheduleAlarm(now);
    return new Response(null, { status: 101, webSocket: client });
  }

  async onMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const now = Date.now();
    const att = getAttachment(ws);
    const queued = this.helloQueue.get(att.connId);
    if (queued) {
      // A client may send actions right after `hello` without waiting for `welcome`. Token hashing awaits
      // crypto.subtle (no input gate), so keep such messages and replay them in order once hello is done.
      if (queued.length >= MAX_QUEUED_DURING_HELLO)
        closeSocket(ws, CLOSE_CODES.POLICY, "too many messages before welcome");
      else queued.push(raw);
      return;
    }
    if (!isOpen(ws)) return;
    if (!this.load()) {
      closeSocket(ws, CLOSE_CODES.ROOM_GONE, "room gone");
      return;
    }
    if (!this.limiter.takeGlobal(att.connId, now)) return this.reject(ws, att, now, "rate_limited");
    if (typeof raw !== "string")
      return this.reject(ws, att, now, "bad_request", undefined, "Nur Textnachrichten erlaubt.");
    if (tooLarge(raw)) return this.reject(ws, att, now, "too_large");
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return this.reject(ws, att, now, "bad_request", undefined, "Ungültiges JSON.");
    }
    const cid = cidOf(json);

    const helloVersion = isObject(json) && json.t === "hello" && typeof json.v === "number" ? json.v : null;
    if (helloVersion !== null && helloVersion !== PROTOCOL_VERSION) {
      closeSocket(ws, CLOSE_CODES.VERSION, "protocol version");
      return;
    }
    const parsed = parseClientMessage(json);
    if (att.role === "pending" && (!parsed.ok || parsed.value.t !== "hello")) {
      closeSocket(ws, CLOSE_CODES.TOKEN_INVALID, "hello expected");
      return;
    }
    if (!parsed.ok)
      return this.reject(ws, att, now, "bad_request", cid, `Ungültige Nachricht (${parsed.path || "t"}).`);
    const msg = parsed.value;
    if (att.role === "player" && now - (att.seenAt ?? att.since) >= SEEN_UPDATE_MS)
      setAttachment(ws, { ...att, seenAt: now });
    if (!this.limiter.takeFor(att.connId, msg.t, now)) return this.reject(ws, att, now, "rate_limited", cid);
    if (msg.t === "hello") {
      this.helloQueue.set(att.connId, []);
      try {
        await this.onHello(ws, msg.token, now);
      } finally {
        const rest = this.helloQueue.get(att.connId) ?? [];
        this.helloQueue.delete(att.connId);
        for (const next of rest) await this.onMessage(ws, next);
      }
      return;
    }

    let destroy: { code: number; reason: string } | null = null;
    try {
      const { out } = this.run((out) => {
        this.syncPresence(now, out);
        const player = att.playerId ? this.store.getPlayer(att.playerId) : null;
        if (player?.status !== "active") {
          out.close(ws, player?.status === "kicked" ? CLOSE_CODES.KICKED : CLOSE_CODES.TOKEN_INVALID, "not a player");
          return;
        }
        this.touch(now);
        handleMessage(this, { ws, att, player }, msg, now, out);
      });
      destroy = out.destroy;
    } catch (e) {
      this.sendError(ws, cid, e);
    }
    if (destroy) await this.destroy(destroy.code, destroy.reason);
    else if (this.alarmDirty) await this.scheduleAlarm(now);
  }

  private async onHello(ws: WebSocket, token: string, now: number): Promise<void> {
    const hash = await hashToken(token);
    if (!isOpen(ws)) return;
    try {
      this.run((out) => {
        const room = this.load();
        if (!room) {
          out.close(ws, CLOSE_CODES.ROOM_GONE, "room gone");
          return;
        }
        const player = this.store.getPlayerByTokenHash(hash);
        if (!player || player.status === "left") {
          out.close(ws, CLOSE_CODES.TOKEN_INVALID, "token invalid");
          return;
        }
        if (player.status === "kicked") {
          out.close(ws, CLOSE_CODES.KICKED, "kicked");
          return;
        }
        const att = getAttachment(ws);
        if (att.role === "player" && att.playerId !== player.id) {
          out.close(ws, CLOSE_CODES.POLICY, "identity change");
          return;
        }
        setAttachment(ws, { ...att, role: "player", playerId: player.id });
        const own = this.sockets()
          .filter((s) => s.att.role === "player" && s.att.playerId === player.id && s.ws !== ws)
          .sort((a, b) => a.att.since - b.att.since);
        while (own.length >= MAX_SOCKETS_PER_PLAYER) {
          const oldest = own.shift();
          if (oldest) out.close(oldest.ws, CLOSE_CODES.REPLACED, "replaced by newer socket");
        }
        this.touch(now);
        const round = this.currentRound();
        if (round && room.phase === "playing" && !this.store.getCard(round.no, player.id)) {
          this.dealCard(round, player.id, this.signatures(round.no));
        }
        this.syncPresence(now, out, { force: true });
        this.maybeAutoTransferHost(now, out);
        // The new socket gets a snapshot built after commit instead of this run's broadcasts.
        out.skip = ws;
        out.first(ws, () => this.welcome(player.id));
      });
    } catch (e) {
      this.sendError(ws, undefined, e);
    }
    await this.scheduleAlarm(now);
  }

  async onClose(ws: WebSocket): Promise<void> {
    const att = getAttachment(ws);
    this.limiter.forget(att.connId);
    if (att.role !== "player" || !this.load()) return;
    const now = Date.now();
    this.run((out) => {
      this.syncPresence(now, out, { exclude: ws, force: true });
      this.maybeAutoTransferHost(now, out);
    });
    await this.scheduleAlarm(now);
  }

  private reject(
    ws: WebSocket,
    att: SocketAttachment,
    now: number,
    code: ErrorCode,
    cid?: string,
    message?: string,
  ): void {
    if (att.role === "pending") {
      closeSocket(ws, CLOSE_CODES.TOKEN_INVALID, "hello expected");
      return;
    }
    sendJson(ws, { t: "error", ...(cid ? { cid } : {}), code, message: message ?? ERROR_MESSAGES[code] });
    if (this.limiter.violation(att.connId, now)) closeSocket(ws, CLOSE_CODES.POLICY, "too many violations");
  }

  private sendError(ws: WebSocket, cid: string | undefined, e: unknown): void {
    if (e instanceof AppError) {
      sendJson(ws, { t: "error", ...(cid ? { cid } : {}), code: e.code, message: e.message });
      return;
    }
    console.error("room handler failed", e);
    sendJson(ws, { t: "error", ...(cid ? { cid } : {}), code: "internal", message: ERROR_MESSAGES.internal });
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function cidOf(json: unknown): string | undefined {
  return isObject(json) && typeof json.cid === "string" && json.cid.length <= 64 ? json.cid : undefined;
}

function trySend(ws: WebSocket, data: string): void {
  try {
    ws.send(data);
  } catch {
    // closed meanwhile
  }
}
