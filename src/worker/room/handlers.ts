// One function per client message type. All run inside RoomEngine.run(): synchronous, inside one SQLite
// transaction; throwing an AppError rolls back and is answered with `error { cid, code, message }`.
import { evaluate, isCellInLine } from "../../shared/bingo";
import { freeCenterIndex, hasFreeCenter } from "../../shared/card";
import type { CardSize, PlayerId, RoomSettings } from "../../shared/model";
import { uniqueName, validateName } from "../../shared/names";
import type { ClientMessage } from "../../shared/protocol";
import { CLOSE_CODES } from "../../shared/protocol";
import {
  duplicateTermMessage,
  MAX_CUSTOM_TERMS,
  MAX_POOL_TERMS,
  normalizeTerm,
  validateTerm,
} from "../../shared/terms";
import { AppError } from "../errors";
import type { RoomEngine } from "./engine";
import type { Outbox, SocketAttachment } from "./sockets";
import type { CardRow, PlayerRow, RoundRow, TermRow } from "./store";
import { progressOf, winnerOf } from "./views";

export interface Client {
  ws: WebSocket;
  att: SocketAttachment;
  player: PlayerRow;
}

type Msg<T extends ClientMessage["t"]> = Extract<ClientMessage, { t: T }>;

export function handleMessage(e: RoomEngine, c: Client, msg: ClientMessage, now: number, out: Outbox): void {
  switch (msg.t) {
    case "hello": // re-hello is answered by the engine (async token check); treat like resync here
    case "resync":
      out.to(c.ws, () => e.welcome(c.player.id));
      return;
    case "mark":
      mark(e, c, msg, now, out);
      return;
    case "unmark":
      unmark(e, c, msg, now, out);
      return;
    case "rename":
      rename(e, c, msg, now, out);
      return;
    case "avatar":
      avatar(e, c, msg, out);
      return;
    case "leave":
      leave(e, c, now, out);
      return;
  }
  // host:* from here on
  if (e.requireRoom().hostId !== c.player.id) throw new AppError("forbidden");
  switch (msg.t) {
    case "host:start":
      hostStart(e, c, msg, now, out);
      return;
    case "host:newRound":
      hostNewRound(e, c, msg, now, out);
      return;
    case "host:terms":
      hostTerms(e, c, msg, now, out);
      return;
    case "host:settings":
      hostSettings(e, c, msg, out);
      return;
    case "host:kick":
      hostKick(e, c, msg, now, out);
      return;
    case "host:transfer":
      hostTransfer(e, c, msg, now, out);
      return;
    case "host:close":
      ack(c, msg.cid, out);
      out.destroy = { code: CLOSE_CODES.ROOM_GONE, reason: "room closed" };
      return;
  }
}

function ack(c: Client, cid: string, out: Outbox): void {
  out.to(c.ws, { t: "ack", cid });
}

// ---------- marking ----------

function cardFor(e: RoomEngine, c: Client, roundNo: number, cell: number): { round: RoundRow; card: CardRow } {
  const room = e.requireRoom();
  const round = room.phase === "playing" ? e.currentRound() : null;
  if (!round) throw new AppError("round_not_running");
  if (roundNo !== round.no) throw new AppError("stale_round");
  if (cell >= round.cardSize * round.cardSize || cell === freeCenterIndex(round.cardSize, round.freeCenter)) {
    throw new AppError("cell_invalid");
  }
  const card = e.store.getCard(round.no, c.player.id) ?? e.dealCard(round, c.player.id, e.signatures(round.no));
  return { round, card };
}

function mark(e: RoomEngine, c: Client, msg: Msg<"mark">, now: number, out: Outbox): void {
  const { round, card } = cardFor(e, c, msg.round, msg.cell);
  const bit = 1 << msg.cell;
  if (card.marks & bit) {
    ack(c, msg.cid, out); // idempotent
    return;
  }
  card.marks |= bit;
  e.store.setMarks(round.no, c.player.id, card.marks);

  let isBingo = false;
  if (card.place === null) {
    const { completed } = evaluate(card.marks, round.cardSize, round.freeCenter);
    const line = completed[0];
    if (line) {
      // Placement = processing order in this single-threaded object.
      card.place = e.store.countWinners(round.no) + 1;
      card.bingoAt = now;
      card.line = line;
      e.store.setBingo(round.no, c.player.id, now, card.place, line);
      isBingo = true;
    }
  }

  const termId = card.cells[msg.cell] as string;
  const termText = e.terms().get(termId)?.text ?? "?";
  const name = c.player.name;
  const ev = e.emit("marked", { playerId: c.player.id, name, termId, termText, cell: msg.cell }, now, msg.cell);
  out.all({ t: "marked", seq: ev.seq, ev, progress: progressOf(card, round) });

  if (isBingo && card.place !== null && card.line) {
    e.queueBingo({
      roomCode: e.requireRoom().code,
      roundNo: round.no,
      playerId: c.player.id,
      name,
      place: card.place,
      playersInRound: e.store.countCards(round.no),
    });
    const bev = e.emit(
      "bingo",
      { playerId: c.player.id, name, place: card.place, line: card.line, elapsedMs: now - round.startedAt },
      now,
    );
    const winner = winnerOf(card, round, name);
    if (winner) out.all({ t: "bingo", seq: bev.seq, ev: bev, winner });
  }
  ack(c, msg.cid, out);
}

function unmark(e: RoomEngine, c: Client, msg: Msg<"unmark">, now: number, out: Outbox): void {
  const { round, card } = cardFor(e, c, msg.round, msg.cell);
  const bit = 1 << msg.cell;
  if (!(card.marks & bit)) {
    ack(c, msg.cid, out); // idempotent
    return;
  }
  if (card.line && isCellInLine(msg.cell, card.line, round.cardSize)) throw new AppError("cell_locked");
  card.marks &= ~bit;
  e.store.setMarks(round.no, c.player.id, card.marks);
  const termId = card.cells[msg.cell] as string;
  const termText = e.terms().get(termId)?.text ?? "?";
  const refSeq = e.store.lastMarkedSeq(c.player.id, round.no, msg.cell);
  const ev = e.emit(
    "unmarked",
    { playerId: c.player.id, name: c.player.name, termId, termText, cell: msg.cell, refSeq },
    now,
    msg.cell,
  );
  out.all({ t: "unmarked", seq: ev.seq, ev, progress: progressOf(card, round) });
  ack(c, msg.cid, out);
}

// ---------- own player ----------

function rename(e: RoomEngine, c: Client, msg: Msg<"rename">, now: number, out: Outbox): void {
  const check = validateName(msg.name);
  if (!check.ok) throw new AppError("name_invalid", check.message);
  if (check.name === c.player.name) {
    ack(c, msg.cid, out);
    return;
  }
  const taken = (key: string) => e.store.isNameKeyTaken(key, c.player.id);
  if (taken(check.key)) {
    const suggestion = uniqueName(check.name, taken).name;
    throw new AppError("name_taken", `„${check.name}“ ist schon vergeben. Wie wäre es mit „${suggestion}“?`);
  }
  e.store.renamePlayer(c.player.id, check.name, check.key);
  if (e.requireRoom().hostId === c.player.id) e.markListingDirty(); // host name is shown in the directory
  const from = c.player.name;
  const player: PlayerRow = { ...c.player, name: check.name, nameKey: check.key };
  const ev = e.emit("renamed", { playerId: player.id, from, to: player.name }, now);
  out.all({ t: "player", seq: ev.seq, player: e.summaryOf(player), ev });
  ack(c, msg.cid, out);
}

function avatar(e: RoomEngine, c: Client, msg: Msg<"avatar">, out: Outbox): void {
  const color = e.checkColor(msg.color);
  const emoji = e.checkEmoji(msg.emoji);
  if (color === c.player.color && emoji === c.player.emoji) {
    ack(c, msg.cid, out);
    return;
  }
  e.store.setAvatar(c.player.id, color, emoji);
  const player: PlayerRow = { ...c.player, color, emoji };
  out.all({ t: "player", seq: e.nextSeq(), player: e.summaryOf(player) });
  ack(c, msg.cid, out);
}

function leave(e: RoomEngine, c: Client, now: number, out: Outbox): void {
  removePlayer(e, c.player, "left", now, out);
  out.closePlayer(c.player.id, 1000, "left");
}

/** Leave / kick (host or admin): feed event, `playerLeft`, host succession. The caller closes the sockets. */
export function removePlayer(e: RoomEngine, p: PlayerRow, reason: "left" | "kicked", now: number, out: Outbox): void {
  e.store.setStatus(p.id, reason, now);
  e.markListingDirty();
  const ev = e.emit("left", { playerId: p.id, name: p.name, reason }, now);
  out.all({ t: "playerLeft", seq: ev.seq, playerId: p.id, ev });
  if (e.requireRoom().hostId === p.id) {
    const next = e.pickSuccessor(p.id, false);
    if (next) e.transferHost(next, "auto", now, out);
  }
}

// ---------- host ----------

function hostStart(e: RoomEngine, c: Client, msg: Msg<"host:start">, now: number, out: Outbox): void {
  if (e.requireRoom().phase === "playing") {
    throw new AppError("bad_request", "Die Runde läuft schon. Für neue Karten „Neue Runde“ wählen.");
  }
  e.startRound(now, out);
  ack(c, msg.cid, out);
}

function hostNewRound(e: RoomEngine, c: Client, msg: Msg<"host:newRound">, now: number, out: Outbox): void {
  const room = e.requireRoom();
  if (msg.settings) {
    const cardSize = msg.settings.cardSize ?? room.settings.cardSize;
    const freeCenter = msg.settings.freeCenter ?? room.settings.freeCenter;
    room.settings = { ...room.settings, cardSize, freeCenter }; // saved with the round's seq writes
  }
  e.startRound(now, out); // checks the pool size for the (new) settings
  ack(c, msg.cid, out);
}

function hostSettings(e: RoomEngine, c: Client, msg: Msg<"host:settings">, out: Outbox): void {
  const room = e.requireRoom();
  const next: RoomSettings = { ...room.settings };
  if (msg.title !== undefined) next.title = e.normalizeTitle(msg.title);
  if (msg.cardSize !== undefined) next.cardSize = msg.cardSize;
  if (msg.freeCenter !== undefined) next.freeCenter = msg.freeCenter;
  if (msg.maxPlayers !== undefined) next.maxPlayers = msg.maxPlayers;
  const prev = room.settings;
  if (
    next.title === prev.title &&
    next.cardSize === prev.cardSize &&
    next.freeCenter === prev.freeCenter &&
    next.maxPlayers === prev.maxPlayers
  ) {
    ack(c, msg.cid, out);
    return;
  }
  if (next.cardSize !== prev.cardSize || next.freeCenter !== prev.freeCenter) {
    e.checkPool(next.cardSize, hasFreeCenter(next.cardSize as CardSize, next.freeCenter), e.termCount());
  }
  room.settings = next;
  e.markListingDirty();
  e.broadcastRoom(out, e.nextSeq());
  ack(c, msg.cid, out);
}

function hostTerms(e: RoomEngine, c: Client, msg: Msg<"host:terms">, now: number, out: Outbox): void {
  const room = e.requireRoom();
  const terms = e.terms();
  const keys = new Set([...terms.values()].map((t) => t.key));

  const added: TermRow[] = [];
  for (const raw of msg.add) {
    if (normalizeTerm(raw).length === 0) continue;
    const check = validateTerm(raw);
    if (!check.ok) throw new AppError("terms_invalid", check.message);
    if (keys.has(check.key)) throw new AppError("terms_invalid", duplicateTermMessage(check.text));
    keys.add(check.key);
    added.push({ id: "", text: check.text, key: check.key, source: "custom", enabled: true, addedBy: c.player.id });
  }
  const customCount = [...terms.values()].filter((t) => t.source === "custom").length;
  if (customCount + added.length > MAX_CUSTOM_TERMS) {
    throw new AppError("terms_invalid", `Höchstens ${MAX_CUSTOM_TERMS} eigene Begriffe pro Raum.`);
  }
  const disable = new Set(msg.disable);
  const enable = new Set(msg.enable);
  for (const id of [...disable, ...enable]) {
    if (!terms.has(id)) throw new AppError("terms_invalid", "Unbekannter Begriff.");
    if (disable.has(id) && enable.has(id))
      throw new AppError("bad_request", "Ein Begriff kann nicht gleichzeitig an und aus sein.");
  }

  let disabledCount = 0;
  let enabledCount = 0;
  let poolSize = added.length;
  for (const t of terms.values()) {
    const on = disable.has(t.id) ? false : enable.has(t.id) ? true : t.enabled;
    if (t.enabled && !on) disabledCount++;
    if (!t.enabled && on) enabledCount++;
    if (on) poolSize++;
  }
  if (added.length === 0 && disabledCount === 0 && enabledCount === 0) {
    ack(c, msg.cid, out);
    return;
  }
  if (poolSize > MAX_POOL_TERMS) throw new AppError("terms_invalid", `Höchstens ${MAX_POOL_TERMS} aktive Begriffe.`);
  const { cardSize, freeCenter } = room.settings;
  e.checkPool(cardSize, hasFreeCenter(cardSize, freeCenter), poolSize);

  for (const t of added) e.store.insertTerm({ ...t, id: e.newCustomTermId() });
  for (const t of terms.values()) {
    const on = disable.has(t.id) ? false : enable.has(t.id) ? true : t.enabled;
    if (on !== t.enabled) e.store.setTermEnabled(t.id, on);
  }
  e.invalidateTerms();
  const ev = e.emit("termsChanged", { added: added.length, disabled: disabledCount, enabled: enabledCount }, now);
  e.broadcastRoom(out, ev.seq, ev);
  ack(c, msg.cid, out);
}

function targetOf(e: RoomEngine, c: Client, playerId: PlayerId): PlayerRow {
  const target = e.store.getPlayer(playerId);
  if (target?.status !== "active") throw new AppError("bad_request", "Diese Person ist nicht (mehr) im Raum.");
  if (target.id === c.player.id) throw new AppError("bad_request", "Das geht nicht mit dir selbst.");
  return target;
}

function hostKick(e: RoomEngine, c: Client, msg: Msg<"host:kick">, now: number, out: Outbox): void {
  const target = targetOf(e, c, msg.playerId);
  removePlayer(e, target, "kicked", now, out);
  out.closePlayer(target.id, CLOSE_CODES.KICKED, "kicked");
  ack(c, msg.cid, out);
}

function hostTransfer(e: RoomEngine, c: Client, msg: Msg<"host:transfer">, now: number, out: Outbox): void {
  const target = targetOf(e, c, msg.playerId);
  e.transferHost(target, "transfer", now, out);
  ack(c, msg.cid, out);
}
