// DEV ONLY: in-browser fake backend so the UI can be clicked through without the worker.
// Enabled with `?mock` in the URL while running `vite` (import.meta.env.DEV). Never part of production
// builds: main.tsx imports this file dynamically inside an `import.meta.env.DEV` branch.
//
//   ?mock          bots join and play on their own
//   ?mock=still    bots join but only act when told to (screenshots): window.__bsbMock.tick(n)
//   ?mock=fast     bots play quickly
//
//   ?mock&demo     also seeds demo rooms and a demo leaderboard (once)
//
// window.__bsbMock: { tick(n), bingo(), drop(ms), bots(n), state(), demo(), adminDisabled(on), resetHall() }
// Hall endpoints (room list, leaderboard, config, admin) live in mock-hall.ts; admin password "dev-admin".

import type { AdminRoomResponse, CreateRoomRequest, JoinRequest, RoomListing } from "../../shared/api";
import { AVATAR_COLOR_IDS } from "../../shared/data/avatars";
import type {
  CardCell,
  CardSize,
  FeedEvent,
  Line,
  PlayerSummary,
  Progress,
  RoomSettings,
  RoomView,
  RoundView,
  TermView,
  Winner,
} from "../../shared/model";
import { generateName } from "../../shared/namegen";
import type { ClientMessage, ServerMessage } from "../../shared/protocol";
import { generateRoomCode, parseRoomCode } from "../../shared/roomcode";
import { evaluate, freeIndex, hasBit, lineCells, popcount, setBit } from "../lib/lines";
import { termKey } from "../lib/terms";
import { enabledTerms, hall, hallFetch, type RoomsBridge, recordBingo, saveHall, seedBoard } from "./mock-hall";
import { transport } from "./transport";

interface MPlayer {
  id: string;
  name: string;
  color: string;
  emoji: string | null;
  token: string;
  bot: boolean;
  status: "active" | "kicked" | "left";
}

interface MCard {
  cells: (CardCell | null)[];
  marks: number;
  place: number | null;
  line: Line | null;
}

interface MRound {
  no: number;
  startedAt: number;
  cardSize: CardSize;
  freeCenter: boolean;
  winners: Winner[];
}

interface MRoom {
  code: string;
  phase: "lobby" | "playing";
  hostId: string;
  settings: RoomSettings;
  terms: TermView[];
  seq: number;
  round: MRound | null;
  players: MPlayer[];
  cards: Record<string, MCard>;
  events: FeedEvent[];
  botsWanted: number;
  createdAt?: number;
  updatedAt?: number;
}

const LS_KEY = "bsb:mock:v1";
const mode = new URLSearchParams(location.search).get("mock") ?? "";
const TICK_MS = mode === "fast" ? 700 : 2400;

const rooms: Record<string, MRoom> = (() => {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) ?? "{}") as Record<string, MRoom>;
  } catch {
    return {};
  }
})();

function persist(): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(rooms));
  } catch {
    // ignore
  }
}

const rnd = (n: number) => Math.floor(Math.random() * n);
const pick = <T>(a: T[]): T => a[rnd(a.length)] as T;
function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}
const randId = (p: string) => p + Math.random().toString(36).slice(2, 12);

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function uniqueName(room: MRoom, wanted: string): { name: string; adjusted: boolean } {
  const taken = new Set(room.players.filter((p) => p.status === "active").map((p) => termKey(p.name)));
  if (!taken.has(termKey(wanted))) return { name: wanted, adjusted: false };
  for (let i = 2; ; i++) {
    const n = `${wanted} ${i}`;
    if (!taken.has(termKey(n))) return { name: n, adjusted: true };
  }
}

function leastUsedColor(room: MRoom): string {
  const counts = new Map(AVATAR_COLOR_IDS.map((c) => [c, 0]));
  for (const p of room.players) counts.set(p.color, (counts.get(p.color) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => a[1] - b[1])[0]![0];
}

// ---------- views ----------

function roomView(r: MRoom): RoomView {
  return {
    code: r.code,
    title: r.settings.title,
    phase: r.phase,
    hostId: r.hostId,
    settings: r.settings,
    termCount: r.terms.filter((t) => t.enabled).length,
    locked: false,
  };
}

function roundView(r: MRoom): RoundView | null {
  return r.round ? { ...r.round, winners: [...r.round.winners] } : null;
}

function progressOf(r: MRoom, playerId: string): Progress | null {
  const card = r.cards[playerId];
  const round = r.round;
  if (!card || !round) return null;
  const free = freeIndex(round.cardSize, round.freeCenter);
  const grid = free >= 0 ? setBit(card.marks, free, true) : card.marks;
  return {
    playerId,
    marked: popcount(card.marks),
    cells: card.cells.filter((c) => c !== null).length,
    toBingo: card.place ? 0 : evaluate(grid, round.cardSize).toBingo,
    grid,
    place: card.place,
  };
}

function summary(r: MRoom, p: MPlayer): PlayerSummary {
  return {
    id: p.id,
    name: p.name,
    color: p.color,
    emoji: p.emoji,
    isHost: p.id === r.hostId,
    online: p.bot || [...sockets].some((s) => s.playerId === p.id && s.code === r.code),
    progress: progressOf(r, p.id),
  };
}

function active(r: MRoom): MPlayer[] {
  return r.players.filter((p) => p.status === "active");
}

function addEvent<T extends FeedEvent>(r: MRoom, ev: Omit<T, "seq" | "ts" | "round">): T {
  r.seq++;
  r.updatedAt = Date.now();
  const full = { ...ev, seq: r.seq, ts: Date.now(), round: r.round?.no ?? null } as T;
  r.events.push(full);
  if (r.events.length > 200) r.events.shift();
  return full;
}

// ---------- sockets ----------

const sockets = new Set<MockSocket>();
let refuseUntil = 0;

function broadcast(r: MRoom, msg: ServerMessage | ((s: MockSocket) => ServerMessage)): void {
  for (const s of sockets) {
    if (s.code === r.code && s.playerId) s.deliver(typeof msg === "function" ? msg(s) : msg);
  }
  persist();
}

class MockSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readyState = 0;
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  code: string;
  playerId: string | null = null;

  constructor(url: string) {
    const m = /\/api\/rooms\/([^/]+)\/ws$/.exec(new URL(url).pathname);
    this.code = parseRoomCode(decodeURIComponent(m?.[1] ?? "")) ?? "";
    setTimeout(() => {
      if (Date.now() < refuseUntil || !rooms[this.code]) {
        this.readyState = 3;
        this.onerror?.(new Event("error"));
        this.onclose?.(new CloseEvent("close", { code: 1006 }));
        return;
      }
      this.readyState = 1;
      sockets.add(this);
      this.onopen?.(new Event("open"));
    }, 60);
  }

  deliver(msg: ServerMessage | string): void {
    if (this.readyState !== 1) return;
    const data = typeof msg === "string" ? msg : JSON.stringify(msg);
    setTimeout(() => this.onmessage?.(new MessageEvent("message", { data })), 15);
  }

  send(data: string): void {
    if (this.readyState !== 1) return;
    if (data === "ping") {
      this.deliver("pong");
      return;
    }
    let msg: ClientMessage;
    try {
      msg = JSON.parse(data) as ClientMessage;
    } catch {
      return;
    }
    setTimeout(() => handle(this, msg), 20);
  }

  close(code = 1000): void {
    this.serverClose(code, false);
  }

  serverClose(code: number, notify = true): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    sockets.delete(this);
    const r = rooms[this.code];
    const pid = this.playerId;
    if (r && pid && ![...sockets].some((s) => s.playerId === pid)) {
      const p = r.players.find((x) => x.id === pid);
      if (p && p.status === "active") {
        r.seq++;
        broadcast(r, { t: "presence", seq: r.seq, playerId: pid, online: false });
      }
    }
    if (notify) setTimeout(() => this.onclose?.(new CloseEvent("close", { code })), 10);
  }
}

function welcome(r: MRoom, s: MockSocket): ServerMessage {
  const pid = s.playerId!;
  const card = r.cards[pid];
  return {
    t: "welcome",
    seq: r.seq,
    you: { playerId: pid, isHost: pid === r.hostId },
    room: roomView(r),
    round: roundView(r),
    card: card ? { cells: card.cells, marks: card.marks, place: card.place, winningLine: card.line } : null,
    players: active(r).map((p) => summary(r, p)),
    feed: r.events.slice(-50),
    terms: pid === r.hostId ? r.terms : undefined,
  };
}

function makeCard(r: MRoom): MCard {
  const round = r.round!;
  const pool = r.terms.filter((t) => t.enabled).map((t) => ({ id: t.id, text: t.text }));
  const free = freeIndex(round.cardSize, round.freeCenter);
  const need = round.cardSize * round.cardSize - (free >= 0 ? 1 : 0);
  const picked = shuffle(pool).slice(0, need);
  const cells: (CardCell | null)[] = [];
  for (let i = 0, j = 0; i < round.cardSize * round.cardSize; i++)
    cells.push(i === free ? null : (picked[j++] ?? null));
  return { cells, marks: 0, place: null, line: null };
}

function startRound(r: MRoom, settings?: { cardSize?: CardSize; freeCenter?: boolean }): void {
  if (r.round) {
    const ev = addEvent<Extract<FeedEvent, { type: "roundEnded" }>>(r, { type: "roundEnded", roundNo: r.round.no });
    broadcast(r, { t: "roundEnded", seq: r.seq, roundNo: r.round.no, winners: r.round.winners, ev });
  }
  if (settings?.cardSize) r.settings.cardSize = settings.cardSize;
  if (settings?.freeCenter !== undefined) r.settings.freeCenter = settings.freeCenter;
  r.phase = "playing";
  r.round = {
    no: (r.round?.no ?? 0) + 1,
    startedAt: Date.now(),
    cardSize: r.settings.cardSize,
    freeCenter: r.settings.freeCenter && r.settings.cardSize % 2 === 1,
    winners: [],
  };
  r.cards = {};
  for (const p of active(r)) r.cards[p.id] = makeCard(r);
  const ev = addEvent<Extract<FeedEvent, { type: "roundStarted" }>>(r, { type: "roundStarted", roundNo: r.round.no });
  const players = active(r).map((p) => summary(r, p));
  broadcast(r, (s) => {
    const c = r.cards[s.playerId!];
    return {
      t: "roundStarted",
      seq: r.seq,
      room: roomView(r),
      round: roundView(r)!,
      card: c ? { cells: c.cells, marks: c.marks, place: null, winningLine: null } : null,
      players,
      ev,
    };
  });
}

function doMark(r: MRoom, p: MPlayer, cell: number, on: boolean): string | null {
  const round = r.round;
  const card = r.cards[p.id];
  if (!round || !card) return "round_not_running";
  if (cell < 0 || cell >= card.cells.length) return "cell_invalid";
  const term = card.cells[cell];
  if (!term) return "cell_invalid";
  if (hasBit(card.marks, cell) === on) return null;
  if (!on && card.line && lineCells(card.line, round.cardSize).includes(cell)) return "cell_locked";
  card.marks = setBit(card.marks, cell, on);
  if (on) {
    const ev = addEvent<Extract<FeedEvent, { type: "marked" }>>(r, {
      type: "marked",
      playerId: p.id,
      name: p.name,
      termId: term.id,
      termText: term.text,
      cell,
    });
    broadcast(r, { t: "marked", seq: r.seq, ev, progress: progressOf(r, p.id)! });
    const free = freeIndex(round.cardSize, round.freeCenter);
    const res = evaluate(free >= 0 ? setBit(card.marks, free, true) : card.marks, round.cardSize);
    if (!card.place && res.completed.length > 0) {
      card.place = round.winners.length + 1;
      card.line = res.completed[0]!;
      const winner: Winner = {
        playerId: p.id,
        name: p.name,
        place: card.place,
        at: Date.now(),
        elapsedMs: Date.now() - round.startedAt,
        line: card.line,
      };
      round.winners.push(winner);
      recordBingo(r.code, round.no, p.id, p.name, winner.place, Object.keys(r.cards).length);
      const bev = addEvent<Extract<FeedEvent, { type: "bingo" }>>(r, {
        type: "bingo",
        playerId: p.id,
        name: p.name,
        place: winner.place,
        line: winner.line,
        elapsedMs: winner.elapsedMs,
      });
      broadcast(r, { t: "bingo", seq: r.seq, ev: bev, winner });
    }
  } else {
    const ref = [...r.events]
      .reverse()
      .find((e) => e.type === "marked" && e.playerId === p.id && e.cell === cell && e.round === round.no);
    const ev = addEvent<Extract<FeedEvent, { type: "unmarked" }>>(r, {
      type: "unmarked",
      playerId: p.id,
      name: p.name,
      termId: term.id,
      termText: term.text,
      cell,
      refSeq: ref?.seq ?? null,
    });
    broadcast(r, { t: "unmarked", seq: r.seq, ev, progress: progressOf(r, p.id)! });
  }
  return null;
}

function handle(s: MockSocket, msg: ClientMessage): void {
  const r = rooms[s.code];
  if (!r) {
    s.serverClose(4004);
    return;
  }
  if (msg.t === "hello") {
    const p = r.players.find((x) => x.token === msg.token);
    if (p?.status !== "active") {
      s.serverClose(p?.status === "kicked" ? 4003 : 4001);
      return;
    }
    const wasOnline = [...sockets].some((x) => x !== s && x.playerId === p.id);
    s.playerId = p.id;
    s.deliver(welcome(r, s));
    if (!wasOnline) {
      r.seq++;
      broadcast(r, { t: "presence", seq: r.seq, playerId: p.id, online: true });
    }
    ensureBots(r);
    return;
  }
  if (!s.playerId) {
    s.serverClose(4001);
    return;
  }
  const me = r.players.find((x) => x.id === s.playerId)!;
  const isHost = r.hostId === me.id;
  const ack = (cid: string) => s.deliver({ t: "ack", cid });
  const fail = (cid: string, code: string, message: string) =>
    s.deliver({ t: "error", cid, code: code as never, message });
  switch (msg.t) {
    case "resync":
      s.deliver(welcome(r, s));
      return;
    case "mark":
    case "unmark": {
      if (!r.round || msg.round !== r.round.no) return fail(msg.cid, "stale_round", "Diese Runde ist bereits vorbei.");
      const err = doMark(r, me, msg.cell, msg.t === "mark");
      if (err === "cell_locked") return fail(msg.cid, err, "Felder deiner Gewinnlinie bleiben markiert.");
      if (err) return fail(msg.cid, err, "Das ging nicht.");
      return ack(msg.cid);
    }
    case "rename": {
      const name = msg.name.trim();
      if (name.length < 2 || name.length > 32)
        return fail(msg.cid, "name_invalid", "Der Name muss 2–32 Zeichen lang sein.");
      if (active(r).some((p) => p.id !== me.id && termKey(p.name) === termKey(name)))
        return fail(msg.cid, "name_taken", `„${name}“ ist schon vergeben.`);
      const from = me.name;
      me.name = name;
      const ev = addEvent<Extract<FeedEvent, { type: "renamed" }>>(r, {
        type: "renamed",
        playerId: me.id,
        from,
        to: name,
      });
      broadcast(r, { t: "player", seq: r.seq, player: summary(r, me), ev });
      return ack(msg.cid);
    }
    case "avatar":
      me.color = msg.color;
      me.emoji = msg.emoji;
      r.seq++;
      broadcast(r, { t: "player", seq: r.seq, player: summary(r, me) });
      return ack(msg.cid);
    case "leave": {
      me.status = "left";
      const ev = addEvent<Extract<FeedEvent, { type: "left" }>>(r, {
        type: "left",
        playerId: me.id,
        name: me.name,
        reason: "left",
      });
      for (const x of [...sockets]) if (x.playerId === me.id) x.serverClose(1000);
      broadcast(r, { t: "playerLeft", seq: r.seq, playerId: me.id, ev });
      return;
    }
  }
  if (!isHost) return fail(msg.cid, "forbidden", "Das darf nur der Host.");
  switch (msg.t) {
    case "host:start":
      if (r.phase === "playing") return ack(msg.cid);
      startRound(r);
      return ack(msg.cid);
    case "host:newRound":
      startRound(r, msg.settings);
      return ack(msg.cid);
    case "host:kick": {
      const p = r.players.find((x) => x.id === msg.playerId);
      if (!p || p.id === me.id) return fail(msg.cid, "bad_request", "Unbekannter Spieler.");
      p.status = "kicked";
      for (const x of [...sockets]) if (x.playerId === p.id) x.serverClose(4003);
      const ev = addEvent<Extract<FeedEvent, { type: "left" }>>(r, {
        type: "left",
        playerId: p.id,
        name: p.name,
        reason: "kicked",
      });
      broadcast(r, { t: "playerLeft", seq: r.seq, playerId: p.id, ev });
      return ack(msg.cid);
    }
    case "host:transfer": {
      const p = active(r).find((x) => x.id === msg.playerId);
      if (!p) return fail(msg.cid, "bad_request", "Unbekannter Spieler.");
      const from = r.hostId;
      r.hostId = p.id;
      const ev = addEvent<Extract<FeedEvent, { type: "hostChanged" }>>(r, {
        type: "hostChanged",
        from,
        to: p.id,
        toName: p.name,
        reason: "transfer",
      });
      broadcast(r, { t: "room", seq: r.seq, room: roomView(r), ev });
      return ack(msg.cid);
    }
    case "host:close":
      ack(msg.cid);
      for (const x of [...sockets]) if (x.code === r.code) x.serverClose(4004);
      delete rooms[r.code];
      persist();
      return;
    case "host:settings":
    case "host:terms":
      return ack(msg.cid);
  }
}

// ---------- bots ----------

const botTimers = new Map<string, ReturnType<typeof setInterval>>();

function addBot(r: MRoom): void {
  const g = generateName();
  const { name } = uniqueName(r, g.name);
  const p: MPlayer = {
    id: randId("p_"),
    name,
    color: leastUsedColor(r),
    emoji: g.emoji,
    token: randId("t"),
    bot: true,
    status: "active",
  };
  r.players.push(p);
  if (r.round) r.cards[p.id] = makeCard(r);
  const ev = addEvent<Extract<FeedEvent, { type: "joined" }>>(r, { type: "joined", playerId: p.id, name: p.name });
  broadcast(r, { t: "player", seq: r.seq, player: summary(r, p), ev });
}

function botStep(r: MRoom, preferBingo = false): void {
  if (!r.round) return;
  const bots = active(r).filter((p) => p.bot && !r.cards[p.id]?.place);
  if (bots.length === 0) return;
  const p = pick(bots);
  const card = r.cards[p.id];
  if (!card) return;
  const size = r.round.cardSize;
  const free = freeIndex(size, r.round.freeCenter);
  const marks = free >= 0 ? setBit(card.marks, free, true) : card.marks;
  if (!preferBingo && card.marks && Math.random() < 0.06) {
    const marked = card.cells.map((_, i) => i).filter((i) => hasBit(card.marks, i));
    doMark(r, p, pick(marked), false);
    return;
  }
  const open = card.cells.map((c, i) => (c && !hasBit(card.marks, i) ? i : -1)).filter((i) => i >= 0);
  if (open.length === 0) return;
  let cell = pick(open);
  if (preferBingo || Math.random() < 0.3) {
    const lines = [...Array(size * 2 + 2).keys()].map((k) => {
      const line: Line =
        k < size
          ? { kind: "row", index: k }
          : k < size * 2
            ? { kind: "col", index: k - size }
            : { kind: "diag", index: k === size * 2 ? 0 : 1 };
      return lineCells(line, size).filter((c) => !hasBit(marks, c));
    });
    const best = lines.filter((l) => l.length > 0).sort((a, b) => a.length - b.length)[0];
    if (best) cell = pick(best);
  }
  doMark(r, p, cell, true);
}

function ensureBots(r: MRoom): void {
  if (botTimers.has(r.code)) return;
  const t = setInterval(
    () => {
      const room = rooms[r.code];
      if (!room) {
        clearInterval(t);
        botTimers.delete(r.code);
        return;
      }
      if (active(room).filter((p) => p.bot).length < room.botsWanted) {
        addBot(room);
        return;
      }
      if (mode !== "still") botStep(room);
    },
    mode === "still" ? 400 : TICK_MS,
  );
  botTimers.set(r.code, t);
}

// ---------- hall bridge (room list, admin moderation) ----------

function listing(r: MRoom): RoomListing {
  const now = Date.now();
  return {
    code: r.code,
    title: r.settings.title,
    hostName: r.players.find((p) => p.id === r.hostId)?.name ?? "?",
    phase: r.phase,
    round: r.round?.no ?? 0,
    playerCount: active(r).length,
    maxPlayers: r.settings.maxPlayers,
    cardSize: r.settings.cardSize,
    createdAt: r.createdAt ?? now,
    updatedAt: r.updatedAt ?? r.createdAt ?? now,
  };
}

function closeRoom(r: MRoom): void {
  for (const x of [...sockets]) if (x.code === r.code) x.serverClose(4004);
  delete rooms[r.code];
  persist();
}

function kickPlayer(r: MRoom, p: MPlayer): void {
  p.status = "kicked";
  for (const x of [...sockets]) if (x.code === r.code && x.playerId === p.id) x.serverClose(4003);
  const ev = addEvent<Extract<FeedEvent, { type: "left" }>>(r, {
    type: "left",
    playerId: p.id,
    name: p.name,
    reason: "kicked",
  });
  broadcast(r, { t: "playerLeft", seq: r.seq, playerId: p.id, ev });
  const next = active(r)[0];
  if (r.hostId === p.id && next) {
    r.hostId = next.id;
    const hev = addEvent<Extract<FeedEvent, { type: "hostChanged" }>>(r, {
      type: "hostChanged",
      from: p.id,
      to: next.id,
      toName: next.name,
      reason: "auto",
    });
    broadcast(r, { t: "room", seq: r.seq, room: roomView(r), ev: hev });
  }
}

const bridge: RoomsBridge = {
  list: () =>
    Object.values(rooms)
      .map(listing)
      .sort((a, b) => b.updatedAt - a.updatedAt),
  detail(code): AdminRoomResponse | null {
    const r = rooms[code];
    if (!r) return null;
    return {
      room: listing(r),
      players: active(r).map((p) => ({
        id: p.id,
        name: p.name,
        isHost: p.id === r.hostId,
        online: p.bot || [...sockets].some((s) => s.playerId === p.id && s.code === r.code),
      })),
    };
  },
  close(code) {
    const r = rooms[code];
    if (!r) return false;
    closeRoom(r);
    return true;
  },
  kick(code, id) {
    const r = rooms[code];
    const p = r ? active(r).find((x) => x.id === id) : undefined;
    if (!r || !p) return false;
    kickPlayer(r, p);
    return true;
  },
};

/** Demo rooms (bots only, they idle until someone opens the room) and a demo leaderboard. */
function seedDemo(): void {
  seedBoard();
  const now = Date.now();
  const specs: [string | null, number, number, number, CardSize, number][] = [
    ["Jour fixe Vertrieb", 3, 7, 50, 5, 2],
    ["Sprint-Review Team Rakete", 0, 4, 50, 4, 6],
    [null, 1, 3, 20, 5, 14],
    ["All-Hands Q4 – mit extra langem Titel, weil es eben ein All-Hands ist", 2, 6, 6, 3, 31],
  ];
  for (const [title, round, count, max, size, minsAgo] of specs) {
    const code = generateRoomCode();
    const r: MRoom = {
      code,
      phase: round > 0 ? "playing" : "lobby",
      hostId: "",
      settings: { title, cardSize: size, freeCenter: size !== 4, maxPlayers: max },
      terms: enabledTerms().map((t) => ({ id: t.id, text: t.text, source: "default", enabled: true })),
      seq: 0,
      round: null,
      players: [],
      cards: {},
      events: [],
      botsWanted: 0,
      createdAt: now - (minsAgo + 40) * 60_000,
    };
    for (let i = 0; i < count; i++) {
      const g = generateName();
      const { name } = uniqueName(r, g.name);
      r.players.push({
        id: randId("p_"),
        name,
        color: leastUsedColor(r),
        emoji: g.emoji,
        token: randId("t"),
        bot: true,
        status: "active",
      });
    }
    r.hostId = r.players[0]!.id;
    if (round > 0) {
      r.round = { no: round, startedAt: now - minsAgo * 60_000, cardSize: size, freeCenter: size !== 4, winners: [] };
      for (const p of r.players) r.cards[p.id] = makeCard(r);
    }
    r.updatedAt = now - minsAgo * 60_000;
    rooms[code] = r;
  }
  persist();
}

// ---------- HTTP ----------

async function mockFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    location.origin,
  );
  const method = (init?.method ?? "GET").toUpperCase();
  await new Promise((res) => setTimeout(res, 120));
  const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : null;
  const path = url.pathname;
  if (path === "/api/health") return json(200, { ok: true });
  const hallRes = hallFetch(path, method, body, new Headers(init?.headers), bridge);
  if (hallRes) return hallRes;
  if (path === "/api/rooms" && method === "POST") {
    const req = body as CreateRoomRequest;
    const code = generateRoomCode();
    const disabled = new Set(req.terms.disabledDefaults);
    const terms: TermView[] = enabledTerms().map((t) => ({
      id: t.id,
      text: t.text,
      source: "default",
      enabled: !disabled.has(t.id),
    }));
    for (const c of req.terms.custom)
      terms.push({ id: randId("c_").slice(0, 8), text: c, source: "custom", enabled: true });
    const host: MPlayer = {
      id: randId("p_"),
      name: req.host.name.trim(),
      color: req.host.color ?? "c06",
      emoji: req.host.emoji ?? null,
      token: randId("t") + randId(""),
      bot: false,
      status: "active",
    };
    const r: MRoom = {
      code,
      phase: "lobby",
      hostId: host.id,
      settings: {
        title: req.settings.title ?? null,
        cardSize: req.settings.cardSize,
        freeCenter: req.settings.freeCenter,
        maxPlayers: req.settings.maxPlayers ?? hall.defaults.maxPlayers,
      },
      terms,
      seq: 0,
      round: null,
      players: [host],
      cards: {},
      events: [],
      botsWanted: Number(new URLSearchParams(location.search).get("bots") ?? 5),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    addEvent<Extract<FeedEvent, { type: "joined" }>>(r, { type: "joined", playerId: host.id, name: host.name });
    rooms[code] = r;
    persist();
    return json(201, { code, playerId: host.id, token: host.token, name: host.name });
  }
  const m = /^\/api\/rooms\/([^/]+)(\/players)?$/.exec(path);
  if (m) {
    const code = parseRoomCode(decodeURIComponent(m[1]!));
    const r = code ? rooms[code] : undefined;
    if (!r) return json(404, { error: "not_found", message: "Diesen Raum gibt es nicht (mehr)." });
    if (!m[2] && method === "GET") {
      return json(200, {
        code: r.code,
        title: r.settings.title,
        phase: r.phase,
        playerCount: active(r).length,
        maxPlayers: r.settings.maxPlayers,
        cardSize: r.settings.cardSize,
      });
    }
    if (m[2] && method === "POST") {
      if (active(r).length >= r.settings.maxPlayers)
        return json(409, { error: "room_full", message: "Der Raum ist voll." });
      const req = body as JoinRequest;
      const { name, adjusted } = uniqueName(r, req.name.trim());
      const p: MPlayer = {
        id: randId("p_"),
        name,
        color: req.color ?? leastUsedColor(r),
        emoji: req.emoji ?? null,
        token: randId("t") + randId(""),
        bot: false,
        status: "active",
      };
      r.players.push(p);
      if (r.round) r.cards[p.id] = makeCard(r);
      const ev = addEvent<Extract<FeedEvent, { type: "joined" }>>(r, { type: "joined", playerId: p.id, name: p.name });
      broadcast(r, { t: "player", seq: r.seq, player: summary(r, p), ev });
      return json(201, { playerId: p.id, token: p.token, name, nameAdjusted: adjusted });
    }
  }
  return json(404, { error: "not_found", message: "Unbekannter Endpunkt (Mock)." });
}

export function installMock(): void {
  transport.fetch = mockFetch as typeof fetch;
  transport.WebSocket = MockSocket as unknown as typeof WebSocket;
  transport.mock = true;
  const anyRoom = () => {
    const code = /\/r\/([^/?]+)/.exec(location.pathname)?.[1];
    return code ? rooms[parseRoomCode(code) ?? ""] : undefined;
  };
  (window as unknown as { __bsbMock: unknown }).__bsbMock = {
    tick(n = 1) {
      const r = anyRoom();
      if (r) for (let i = 0; i < n; i++) botStep(r);
    },
    bingo() {
      const r = anyRoom();
      if (!r?.round) return;
      const before = r.round.winners.length;
      for (let i = 0; i < 40 && r.round.winners.length === before; i++) botStep(r, true);
    },
    drop(ms = 8000) {
      refuseUntil = Date.now() + ms;
      for (const s of [...sockets]) s.serverClose(1006);
    },
    bots(n: number) {
      const r = anyRoom();
      if (r) r.botsWanted = n;
    },
    state: () => anyRoom(),
    demo: seedDemo,
    adminDisabled(on = true) {
      hall.adminDisabled = on;
      saveHall();
    },
    resetHall() {
      localStorage.removeItem("bsb:mock:hall:v1");
      location.reload();
    },
  };
  if (new URLSearchParams(location.search).has("demo") && Object.keys(rooms).length === 0) seedDemo();
  console.info("[mock] Bullshit-Bingo läuft gegen das Mock-Backend (nur Dev).");
}
