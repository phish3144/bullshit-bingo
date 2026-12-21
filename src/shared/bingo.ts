// Bingo evaluation on bitmasks (bit i = cell i, row-major). See docs/PLAN.md §5.5.
// The server is authoritative; the client may use the same functions for display only.
import { freeCenterIndex } from "./card";
import type { CardSize, Line } from "./model";

export function popcount(n: number): number {
  let x = n >>> 0;
  let count = 0;
  while (x) {
    x &= x - 1;
    count++;
  }
  return count;
}

/** Cell indices of a line, in order. */
export function lineCells(line: Line, size: CardSize): number[] {
  const cells: number[] = [];
  for (let k = 0; k < size; k++) {
    if (line.kind === "row") cells.push(line.index * size + k);
    else if (line.kind === "col") cells.push(k * size + line.index);
    else if (line.index === 0) cells.push(k * size + k);
    else cells.push(k * size + (size - 1 - k));
  }
  return cells;
}

export function lineMask(line: Line, size: CardSize): number {
  let mask = 0;
  for (const c of lineCells(line, size)) mask |= 1 << c;
  return mask;
}

const LINE_CACHE = new Map<CardSize, { line: Line; mask: number }[]>();

/** All N rows, N columns and both diagonals – in this order (rows first). */
export function lineMasks(size: CardSize): { line: Line; mask: number }[] {
  let lines = LINE_CACHE.get(size);
  if (!lines) {
    lines = [];
    for (let i = 0; i < size; i++) lines.push({ line: { kind: "row", index: i }, mask: 0 });
    for (let i = 0; i < size; i++) lines.push({ line: { kind: "col", index: i }, mask: 0 });
    lines.push({ line: { kind: "diag", index: 0 }, mask: 0 });
    lines.push({ line: { kind: "diag", index: 1 }, mask: 0 });
    for (const l of lines) l.mask = lineMask(l.line, size);
    LINE_CACHE.set(size, lines);
  }
  return lines;
}

/** Bit of the free field (0 if none). */
export function freeMask(size: CardSize, freeCenter: boolean): number {
  const center = freeCenterIndex(size, freeCenter);
  return center >= 0 ? 1 << center : 0;
}

/** All cells of a card. */
export function fullMask(size: CardSize): number {
  return size * size >= 31 ? -1 >>> 0 : (1 << (size * size)) - 1;
}

export interface Evaluation {
  completed: Line[]; // complete lines in lineMasks() order
  toBingo: number; // fewest missing cells over all lines, 0 = bingo
}

export function evaluate(marks: number, size: CardSize, freeCenter: boolean): Evaluation {
  const m = marks | freeMask(size, freeCenter);
  let toBingo = Number.POSITIVE_INFINITY;
  const completed: Line[] = [];
  for (const { line, mask } of lineMasks(size)) {
    const missing = popcount(mask & ~m);
    if (missing === 0) completed.push(line);
    if (missing < toBingo) toBingo = missing;
  }
  return { completed, toBingo };
}

export function isCellInLine(cell: number, line: Line, size: CardSize): boolean {
  return (lineMask(line, size) & (1 << cell)) !== 0;
}

export function sameLine(a: Line, b: Line): boolean {
  return a.kind === b.kind && a.index === b.index;
}
