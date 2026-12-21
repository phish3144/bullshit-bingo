// Bingo lines for display purposes. The server is authoritative (docs/PLAN.md §5.5);
// the client only uses this for highlights, "noch X" and the mock transport.
import type { CardSize, Line } from "../../shared/model";

export interface LineMask {
  line: Line;
  mask: number;
}

const cache = new Map<CardSize, LineMask[]>();

export function lineCells(line: Line, size: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < size; k++) {
    if (line.kind === "row") out.push(line.index * size + k);
    else if (line.kind === "col") out.push(k * size + line.index);
    else out.push(line.index === 0 ? k * size + k : k * size + (size - 1 - k));
  }
  return out;
}

export function lineMasks(size: CardSize): LineMask[] {
  const hit = cache.get(size);
  if (hit) return hit;
  const lines: Line[] = [];
  for (let i = 0; i < size; i++) lines.push({ kind: "row", index: i });
  for (let i = 0; i < size; i++) lines.push({ kind: "col", index: i });
  lines.push({ kind: "diag", index: 0 }, { kind: "diag", index: 1 });
  const out = lines.map((line) => ({ line, mask: lineCells(line, size).reduce((m, c) => m | (1 << c), 0) }));
  cache.set(size, out);
  return out;
}

/** Index of the free centre cell, or -1. */
export function freeIndex(size: CardSize, freeCenter: boolean): number {
  return freeCenter && size % 2 === 1 ? (size * size - 1) / 2 : -1;
}

export function popcount(n: number): number {
  let x = n >>> 0;
  let c = 0;
  while (x) {
    x &= x - 1;
    c++;
  }
  return c;
}

export function hasBit(mask: number, i: number): boolean {
  return ((mask >>> i) & 1) === 1;
}

export function setBit(mask: number, i: number, on: boolean): number {
  return on ? (mask | (1 << i)) >>> 0 : (mask & ~(1 << i)) >>> 0;
}

/** `marks` must already include the free field if one exists. */
export function evaluate(marks: number, size: CardSize): { completed: Line[]; toBingo: number } {
  let toBingo: number = size;
  const completed: Line[] = [];
  for (const { line, mask } of lineMasks(size)) {
    const missing = popcount(mask & ~marks);
    if (missing === 0) completed.push(line);
    if (missing < toBingo) toBingo = missing;
  }
  return { completed, toBingo };
}

const BINGO_LETTERS = "BINGO";

export function lineLabel(line: Line, size: number): string {
  if (line.kind === "row") return `Zeile ${line.index + 1}`;
  if (line.kind === "col") return size === 5 ? `Spalte ${BINGO_LETTERS[line.index]}` : `Spalte ${line.index + 1}`;
  return line.index === 0 ? "Diagonale ↘" : "Diagonale ↙";
}
