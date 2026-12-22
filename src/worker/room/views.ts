// Pure conversions from stored rows to the shared contract types (src/shared/model.ts, src/shared/api.ts).
import type { RoomListing } from "../../shared/api";
import { evaluate, freeMask, popcount } from "../../shared/bingo";
import { termCellCount } from "../../shared/card";
import type {
  CardView,
  PlayerId,
  PlayerSummary,
  Progress,
  RoomView,
  RoundView,
  TermId,
  TermView,
  Winner,
} from "../../shared/model";
import { ROOM_TTL_MS } from "./constants";
import type { CardRow, PlayerRow, RoomRecord, RoundRow, TermRow } from "./store";

/** Inactivity TTL of a room; rooms created before it was configurable use 24 h. */
export function ttlOf(room: RoomRecord): number {
  return room.ttlMs !== undefined && room.ttlMs > 0 ? room.ttlMs : ROOM_TTL_MS;
}

export function listingOf(room: RoomRecord, hostName: string, playerCount: number, updatedAt: number): RoomListing {
  return {
    code: room.code,
    title: room.settings.title,
    hostName,
    phase: room.phase,
    round: room.currentRound,
    playerCount,
    maxPlayers: room.settings.maxPlayers,
    cardSize: room.settings.cardSize,
    createdAt: room.createdAt,
    updatedAt,
  };
}

export function roomView(room: RoomRecord, termCount: number): RoomView {
  return {
    code: room.code,
    title: room.settings.title,
    phase: room.phase,
    hostId: room.hostId,
    settings: { ...room.settings },
    termCount,
    locked: room.locked,
  };
}

export function progressOf(card: CardRow, round: RoundRow): Progress {
  const { toBingo } = evaluate(card.marks, round.cardSize, round.freeCenter);
  return {
    playerId: card.playerId,
    marked: popcount(card.marks),
    cells: termCellCount(round.cardSize, round.freeCenter),
    toBingo,
    grid: card.marks | freeMask(round.cardSize, round.freeCenter),
    place: card.place,
  };
}

export function playerSummary(p: PlayerRow, hostId: PlayerId, progress: Progress | null): PlayerSummary {
  return {
    id: p.id,
    name: p.name,
    color: p.color,
    emoji: p.emoji,
    isHost: p.id === hostId,
    online: p.online,
    progress,
  };
}

export function winnerOf(card: CardRow, round: RoundRow, name: string): Winner | null {
  if (card.place === null || card.bingoAt === null || card.line === null) return null;
  return {
    playerId: card.playerId,
    name,
    place: card.place,
    at: card.bingoAt,
    elapsedMs: card.bingoAt - round.startedAt,
    line: card.line,
  };
}

export function roundView(round: RoundRow, winners: Winner[]): RoundView {
  return {
    no: round.no,
    startedAt: round.startedAt,
    cardSize: round.cardSize,
    freeCenter: round.freeCenter,
    winners,
  };
}

export function cardView(card: CardRow, terms: ReadonlyMap<TermId, TermRow>): CardView {
  return {
    cells: card.cells.map((id) => (id === null ? null : { id, text: terms.get(id)?.text ?? "?" })),
    marks: card.marks,
    place: card.place,
    winningLine: card.line,
  };
}

export function termView(t: TermRow): TermView {
  return { id: t.id, text: t.text, source: t.source, enabled: t.enabled };
}
