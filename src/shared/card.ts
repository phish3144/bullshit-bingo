// Card generation (server side, isomorphic and unit-tested). See docs/PLAN.md §5.4.
import type { CardSize, TermId } from "./model";
import { randomBelow, type Seed, sfc32 } from "./random";

export const CARD_SIZES: readonly CardSize[] = [3, 4, 5];

export class PoolTooSmallError extends Error {
  constructor(
    readonly need: number,
    readonly have: number,
  ) {
    super("pool_too_small");
    this.name = "PoolTooSmallError";
  }
}

/** The free field only exists for odd sizes and when enabled. */
export function hasFreeCenter(size: CardSize, freeCenter: boolean): boolean {
  return freeCenter && size % 2 === 1;
}

/** Index of the free field (row-major) or -1. */
export function freeCenterIndex(size: CardSize, freeCenter: boolean): number {
  return hasFreeCenter(size, freeCenter) ? (size * size - 1) / 2 : -1;
}

/** Number of cells that carry a term. Equals the hard minimum pool size (§7.4). */
export function termCellCount(size: CardSize, freeCenter: boolean): number {
  return size * size - (hasFreeCenter(size, freeCenter) ? 1 : 0);
}

/** Picks `k` distinct elements in random order (partial Fisher–Yates on a copy). */
export function partialFisherYates<T>(items: readonly T[], k: number, next: () => number): T[] {
  const a = [...items];
  if (k > a.length) throw new RangeError("k > items.length");
  for (let i = 0; i < k; i++) {
    const j = i + randomBelow(next, a.length - i);
    const tmp = a[i] as T;
    a[i] = a[j] as T;
    a[j] = tmp;
  }
  return a.slice(0, k);
}

/**
 * Deterministic card for a pool, size and 128-bit seed. Row-major, `null` marks the free field.
 * The pool must not contain duplicates (the room's term table guarantees that).
 */
export function generateCard(
  pool: readonly TermId[],
  size: CardSize,
  freeCenter: boolean,
  seed: Seed,
): (TermId | null)[] {
  const center = freeCenterIndex(size, freeCenter);
  const need = termCellCount(size, freeCenter);
  if (pool.length < need) throw new PoolTooSmallError(need, pool.length);
  const picked = partialFisherYates(pool, need, sfc32(seed));
  const cells: (TermId | null)[] = [];
  for (let i = 0, j = 0; i < size * size; i++) cells.push(i === center ? null : (picked[j++] as TermId));
  return cells;
}

/** Signature used to detect two identical cards in one round. */
export function cardSignature(cells: readonly (TermId | null)[]): string {
  return cells.map((c) => c ?? "*").join("|");
}
