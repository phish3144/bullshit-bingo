// Signals store for one room session: applies ServerMessages, tracks seq, optimistic marks.
// See docs/PLAN.md §5.3 (protocol) and §5.6 (ordering).
import { batch, computed, signal } from "@preact/signals";
import type { StoredIdentity } from "../../shared/api";
import type {
  CardSize,
  CardView,
  FeedEvent,
  PlayerId,
  PlayerSummary,
  Progress,
  RoomView,
  RoundView,
  TermView,
  Winner,
} from "../../shared/model";
import type { ClientMessage, ServerMessage, WelcomeMessage } from "../../shared/protocol";
import { formatElapsed, medal } from "../lib/format";
import { evaluate, freeIndex, hasBit, lineCells, lineLabel, popcount, setBit } from "../lib/lines";
import { checkRoomExists } from "../net/http";
import { RoomSocket, type SocketStatus, type StatusInfo, type TerminalReason } from "../net/ws-client";
import { loudEffects, quiet } from "../prefs";
import { saveIdentity } from "../storage";
import { errorText } from "./messages";
import { announce, toast } from "./ui";

const FEED_KEEP = 100;
/** Server allows 5 mark/unmark per second per socket (docs/PLAN.md §5.7); stay below it. */
const MARK_LIMIT = 5;
const MARK_WINDOW_MS = 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const ANNOUNCE_MS = 3200;

export class ActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type ActionMessage = Extract<ClientMessage, { cid: string }>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type Action = DistributiveOmit<ActionMessage, "cid">;

interface Pending {
  resolve: () => void;
  reject: (e: ActionError) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface BingoAnnouncement {
  key: number;
  winner: Winner;
  isMe: boolean;
  lineText: string;
  loud: boolean;
}

export interface RoundResult {
  roundNo: number;
  winners: Winner[];
}

let cidCounter = 0;
const nextCid = () => `c${(++cidCounter).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export class RoomStore {
  readonly status = signal<SocketStatus>("connecting");
  readonly statusInfo = signal<StatusInfo>({ attempt: 0, retryAt: null });
  readonly terminal = signal<TerminalReason | null>(null);
  readonly welcomed = signal(false);

  readonly you = signal<{ playerId: PlayerId; isHost: boolean } | null>(null);
  readonly room = signal<RoomView | null>(null);
  readonly round = signal<RoundView | null>(null);
  readonly card = signal<CardView | null>(null);
  readonly players = signal<PlayerSummary[]>([]);
  readonly feed = signal<FeedEvent[]>([]);
  readonly terms = signal<TermView[] | null>(null);
  readonly lastRoundResult = signal<RoundResult | null>(null);
  readonly announcement = signal<BingoAnnouncement | null>(null);
  /** Cell that was just stamped by this client (for the stamp animation). */
  readonly stampCell = signal<{ cell: number; key: number } | null>(null);

  readonly online = computed(() => this.status.value === "online");
  readonly myId = computed(() => this.you.value?.playerId ?? this.identity.playerId);
  readonly me = computed(() => this.players.value.find((p) => p.id === this.myId.value) ?? null);
  readonly isHost = computed(() => {
    const room = this.room.value;
    return room ? room.hostId === this.myId.value : (this.you.value?.isHost ?? false);
  });
  readonly cardSize = computed<CardSize>(() => this.round.value?.cardSize ?? this.room.value?.settings.cardSize ?? 5);
  readonly freeCell = computed(() => {
    const r = this.round.value;
    return r ? freeIndex(r.cardSize, r.freeCenter) : -1;
  });
  /** Cells of the own winning line (locked after bingo). */
  readonly winCells = computed(() => {
    const line = this.card.value?.winningLine;
    return new Set(line ? lineCells(line, this.cardSize.value) : []);
  });
  readonly winners = computed(() => this.round.value?.winners ?? []);
  /** Own progress computed locally (includes optimistic marks). */
  readonly ownProgress = computed(() => {
    const card = this.card.value;
    if (!card) return null;
    const free = this.freeCell.value;
    const marks = free >= 0 ? setBit(card.marks, free, true) : card.marks;
    const cells = card.cells.filter((c) => c !== null).length;
    return { marked: popcount(card.marks), cells, toBingo: evaluate(marks, this.cardSize.value).toBingo };
  });

  private socket: RoomSocket;
  private lastSeq = 0;
  private resyncPending = false;
  private generation = 0; // bumps on every welcome / round start; invalidates rollbacks
  private pending = new Map<string, Pending>();
  private latestOpByCell = new Map<number, string>();
  private announceQueue: BingoAnnouncement[] = [];
  private announceTimer: ReturnType<typeof setTimeout> | undefined;
  private announceKey = 0;
  private markTimes: number[] = [];

  constructor(
    readonly code: string,
    readonly identity: StoredIdentity,
  ) {
    this.socket = new RoomSocket(code, identity.token, {
      onMessage: (m) => this.onMessage(m),
      onStatus: (s, info) => {
        batch(() => {
          this.status.value = s;
          this.statusInfo.value = info;
        });
        if (s !== "online") this.failAllPending();
      },
      onTerminal: (reason) => {
        this.failAllPending();
        this.terminal.value = reason;
      },
      checkRoom: () => checkRoomExists(code),
    });
  }

  start(): void {
    this.socket.start();
  }

  stop(): void {
    this.socket.stop();
    this.failAllPending();
    clearTimeout(this.announceTimer);
  }

  reconnectNow(): void {
    this.socket.reconnectNow();
  }

  /** Restart after 4009 ("replaced by a newer tab") when the user wants to continue here. */
  resume(): void {
    this.terminal.value = null;
    this.socket.stop();
    this.socket.start();
  }

  simulateDrop(): void {
    this.socket.simulateDrop();
  }

  // ---------- actions ----------

  /** Sends an action with a cid; resolves on ack, rejects with ActionError on error/timeout/disconnect. */
  request(action: Action): Promise<void> {
    const cid = nextCid();
    const msg = { ...action, cid } as ActionMessage;
    return new Promise<void>((resolve, reject) => {
      if (!this.socket.send(msg)) {
        reject(new ActionError("offline", "Keine Verbindung – bitte kurz warten."));
        return;
      }
      const timer = setTimeout(() => {
        this.pending.delete(cid);
        reject(new ActionError("timeout", "Keine Antwort vom Server."));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(cid, { resolve, reject, timer });
    });
  }

  /** Request that shows a toast on failure; returns whether it succeeded. */
  async run(action: Action, success?: string): Promise<boolean> {
    try {
      await this.request(action);
      if (success) toast(success, "success");
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : "Das hat nicht geklappt.", "error", 4500);
      return false;
    }
  }

  toggleCell(cell: number): void {
    const card = this.card.value;
    const round = this.round.value;
    if (!card || !round || this.room.value?.phase !== "playing") return;
    if (card.cells[cell] === null || card.cells[cell] === undefined) return;
    if (!this.online.value) {
      toast("Offline – Markieren pausiert, bis die Verbindung wieder steht.", "error");
      return;
    }
    const wasMarked = hasBit(card.marks, cell);
    if (wasMarked && this.winCells.value.has(cell)) {
      toast("Dieses Feld gehört zu deiner Gewinnlinie und bleibt markiert. 🔒");
      return;
    }
    const now = Date.now();
    this.markTimes = this.markTimes.filter((t) => now - t < MARK_WINDOW_MS);
    if (this.markTimes.length >= MARK_LIMIT) {
      toast("Langsam! Höchstens 5 Felder pro Sekunde. 🐢");
      return;
    }
    this.markTimes.push(now);
    const gen = this.generation;
    this.setOwnMark(cell, !wasMarked);
    if (!wasMarked) this.stampCell.value = { cell, key: Date.now() };
    const action: Action = { t: wasMarked ? "unmark" : "mark", round: round.no, cell };
    const p = this.request(action);
    // remember the newest op per cell so an old failure does not undo a newer click
    const marker = `${gen}:${cell}:${Date.now()}:${Math.random()}`;
    this.latestOpByCell.set(cell, marker);
    p.then(
      () => {
        if (this.latestOpByCell.get(cell) === marker) this.latestOpByCell.delete(cell);
      },
      (e: ActionError) => {
        if (gen !== this.generation || this.latestOpByCell.get(cell) !== marker) return;
        this.latestOpByCell.delete(cell);
        this.setOwnMark(cell, wasMarked);
        if (e.code !== "offline" && e.code !== "disconnected") toast(e.message, "error", 4500);
      },
    );
  }

  leave(): void {
    this.socket.send({ t: "leave" });
  }

  // ---------- message handling ----------

  private onMessage(m: ServerMessage): void {
    switch (m.t) {
      case "welcome":
        this.applyWelcome(m);
        return;
      case "ack": {
        const p = this.pending.get(m.cid);
        if (p) {
          clearTimeout(p.timer);
          this.pending.delete(m.cid);
          p.resolve();
        }
        return;
      }
      case "error": {
        const p = m.cid ? this.pending.get(m.cid) : undefined;
        const text = errorText(m.code, m.message);
        if (p && m.cid) {
          clearTimeout(p.timer);
          this.pending.delete(m.cid);
          p.reject(new ActionError(m.code, text));
        } else {
          toast(text, "error", 4500);
        }
        return;
      }
    }
    // broadcasts carry seq
    if (m.seq <= this.lastSeq) return;
    if (this.resyncPending) return;
    if (m.seq > this.lastSeq + 1) {
      this.resyncPending = true;
      this.socket.send({ t: "resync" });
      return;
    }
    this.lastSeq = m.seq;
    batch(() => this.apply(m));
  }

  private applyWelcome(w: WelcomeMessage): void {
    this.generation++;
    this.latestOpByCell.clear();
    this.lastSeq = w.seq;
    this.resyncPending = false;
    batch(() => {
      this.you.value = w.you;
      this.room.value = w.room;
      this.round.value = w.round;
      this.card.value = w.card;
      this.players.value = w.players;
      this.feed.value = w.feed.slice(-FEED_KEEP);
      if (w.terms) this.terms.value = w.terms;
      this.welcomed.value = true;
    });
    const me = w.players.find((p) => p.id === w.you.playerId);
    saveIdentity(this.code, { ...this.identity, name: me?.name ?? this.identity.name });
  }

  private apply(m: Exclude<ServerMessage, WelcomeMessage | { t: "ack" } | { t: "error" }>): void {
    switch (m.t) {
      case "player": {
        this.upsertPlayer(m.player);
        if (m.ev) this.pushFeed(m.ev);
        if (m.player.id === this.myId.value) saveIdentity(this.code, { ...this.identity, name: m.player.name });
        return;
      }
      case "presence":
        this.patchPlayer(m.playerId, (p) => ({ ...p, online: m.online }));
        return;
      case "playerLeft":
        this.players.value = this.players.value.filter((p) => p.id !== m.playerId);
        this.pushFeed(m.ev);
        return;
      case "marked":
      case "unmarked": {
        this.setProgress(m.progress);
        this.pushFeed(m.ev);
        if (m.ev.playerId === this.myId.value && m.ev.round === (this.round.value?.no ?? m.ev.round)) {
          this.setOwnMark(m.ev.cell, m.t === "marked");
        }
        return;
      }
      case "bingo": {
        this.pushFeed(m.ev);
        const round = this.round.value;
        if (round && !round.winners.some((w) => w.playerId === m.winner.playerId)) {
          this.round.value = { ...round, winners: [...round.winners, m.winner].sort((a, b) => a.place - b.place) };
        }
        this.patchPlayer(m.winner.playerId, (p) =>
          p.progress ? { ...p, progress: { ...p.progress, place: m.winner.place, toBingo: 0 } } : p,
        );
        const isMe = m.winner.playerId === this.myId.value;
        if (isMe && this.card.value) {
          this.card.value = { ...this.card.value, place: m.winner.place, winningLine: m.winner.line };
        }
        this.announceBingo(m.winner, isMe);
        return;
      }
      case "roundStarted": {
        this.generation++;
        this.latestOpByCell.clear();
        this.room.value = m.room;
        this.round.value = m.round;
        this.card.value = m.card;
        this.players.value = m.players;
        this.pushFeed(m.ev);
        this.stampCell.value = null;
        this.clearAnnouncements();
        toast(`🔄 Runde ${m.round.no} – neue Karten für alle!`, "info");
        announce(`Runde ${m.round.no} gestartet. Du hast eine neue Karte.`);
        return;
      }
      case "roundEnded":
        this.pushFeed(m.ev);
        this.lastRoundResult.value = { roundNo: m.roundNo, winners: m.winners };
        return;
      case "room": {
        const before = this.room.value?.hostId;
        this.room.value = m.room;
        if (m.terms) this.terms.value = m.terms;
        if (m.ev) this.pushFeed(m.ev);
        if (before && before !== m.room.hostId) {
          this.players.value = this.players.value.map((p) => ({ ...p, isHost: p.id === m.room.hostId }));
          if (m.room.hostId === this.myId.value) {
            toast("👑 Du bist jetzt Host.", "success", 4500);
            announce("Du bist jetzt Host.");
          }
        }
        return;
      }
      case "feed":
        this.pushFeed(m.ev);
        return;
    }
  }

  // ---------- helpers ----------

  private setOwnMark(cell: number, on: boolean): void {
    const card = this.card.value;
    if (!card) return;
    const marks = setBit(card.marks, cell, on);
    if (marks !== card.marks) this.card.value = { ...card, marks };
  }

  private upsertPlayer(p: PlayerSummary): void {
    const list = this.players.value;
    const i = list.findIndex((x) => x.id === p.id);
    this.players.value = i >= 0 ? list.map((x, k) => (k === i ? p : x)) : [...list, p];
  }

  private patchPlayer(id: PlayerId, fn: (p: PlayerSummary) => PlayerSummary): void {
    this.players.value = this.players.value.map((p) => (p.id === id ? fn(p) : p));
  }

  private setProgress(progress: Progress): void {
    this.patchPlayer(progress.playerId, (p) => ({ ...p, progress }));
  }

  private pushFeed(ev: FeedEvent): void {
    const list = this.feed.value;
    if (list.some((e) => e.seq === ev.seq && e.type === ev.type)) return;
    this.feed.value = [...list, ev].slice(-FEED_KEEP);
  }

  private failAllPending(): void {
    if (this.pending.size === 0) return;
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) {
      clearTimeout(p.timer);
      p.reject(new ActionError("disconnected", "Verbindung unterbrochen."));
    }
  }

  // ---------- BINGO announcements ----------

  private announceBingo(winner: Winner, isMe: boolean): void {
    const size = this.cardSize.value;
    const who = isMe ? "Du" : winner.name;
    const text = `BINGO! ${who} – Platz ${winner.place} (nach ${formatElapsed(winner.elapsedMs)})`;
    announce(isMe ? `BINGO! Du bist ${winner.place}. – ${lineLabel(winner.line, size)} komplett.` : text, true);
    if (quiet.value) {
      toast(isMe ? `🤫 Leises BINGO! Du bist ${winner.place}. ${medal(winner.place)}` : `🎉 ${text}`, "bingo", 4000);
      return;
    }
    const a: BingoAnnouncement = {
      key: ++this.announceKey,
      winner,
      isMe,
      lineText: lineLabel(winner.line, size),
      loud: isMe && loudEffects(),
    };
    this.announceQueue.push(a);
    if (!this.announcement.value) this.showNextAnnouncement();
  }

  private showNextAnnouncement(): void {
    clearTimeout(this.announceTimer);
    const next = this.announceQueue.shift() ?? null;
    this.announcement.value = next;
    if (!next) return;
    const ms = this.announceQueue.length > 0 ? 1800 : next.isMe ? ANNOUNCE_MS + 1000 : ANNOUNCE_MS;
    this.announceTimer = setTimeout(() => this.showNextAnnouncement(), ms);
  }

  dismissAnnouncement(): void {
    this.showNextAnnouncement();
  }

  private clearAnnouncements(): void {
    this.announceQueue = [];
    clearTimeout(this.announceTimer);
    this.announcement.value = null;
  }
}
