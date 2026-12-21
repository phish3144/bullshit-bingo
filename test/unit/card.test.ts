import { describe, expect, it } from "vitest";
import {
  cardSignature,
  freeCenterIndex,
  generateCard,
  hasFreeCenter,
  PoolTooSmallError,
  partialFisherYates,
  termCellCount,
} from "../../src/shared/card";
import type { CardSize } from "../../src/shared/model";
import { randomBelow, randomSeed, seedFromHex, seedToHex, sfc32 } from "../../src/shared/random";

const pool = (n: number) => Array.from({ length: n }, (_, i) => `t${String(i).padStart(3, "0")}`);
const SIZES: CardSize[] = [3, 4, 5];

describe("sfc32 / seeds", () => {
  it("is deterministic and seeds round-trip through hex", () => {
    const seed = randomSeed();
    const hex = seedToHex(seed);
    expect(hex).toMatch(/^[0-9a-f]{32}$/);
    expect([...seedFromHex(hex)]).toEqual([...seed]);
    const a = sfc32(seed);
    const b = sfc32(seedFromHex(hex));
    for (let i = 0; i < 100; i++) expect(a()).toBe(b());
  });

  it("returns uint32 values and randomBelow stays in range", () => {
    const next = sfc32([1, 2, 3, 4]);
    for (let i = 0; i < 1000; i++) {
      const x = next();
      expect(Number.isInteger(x) && x >= 0 && x < 2 ** 32).toBe(true);
      const r = randomBelow(next, 7);
      expect(r >= 0 && r < 7).toBe(true);
    }
    expect(() => randomBelow(next, 0)).toThrow();
  });

  it("rejects malformed hex seeds", () => {
    expect(() => seedFromHex("xyz")).toThrow();
  });
});

describe("generateCard", () => {
  it("gives the same card for the same seed", () => {
    const seed = randomSeed();
    expect(generateCard(pool(40), 5, true, seed)).toEqual(generateCard(pool(40), 5, true, seed));
  });

  it("gives different cards for different seeds", () => {
    const cards = new Set(
      Array.from({ length: 50 }, () => cardSignature(generateCard(pool(40), 5, true, randomSeed()))),
    );
    expect(cards.size).toBe(50);
  });

  for (const size of SIZES) {
    for (const free of [true, false]) {
      it(`${size}×${size}, freeCenter=${free}: right cell count, free field only in the middle of odd sizes, no duplicates`, () => {
        const cells = generateCard(pool(60), size, free, randomSeed());
        expect(cells).toHaveLength(size * size);
        const nulls = cells.flatMap((c, i) => (c === null ? [i] : []));
        if (free && size % 2 === 1) expect(nulls).toEqual([(size * size - 1) / 2]);
        else expect(nulls).toEqual([]);
        const terms = cells.filter((c) => c !== null);
        expect(new Set(terms).size).toBe(terms.length);
        expect(terms).toHaveLength(termCellCount(size, free));
      });
    }
  }

  it("helpers agree on the free field", () => {
    expect(hasFreeCenter(5, true)).toBe(true);
    expect(hasFreeCenter(4, true)).toBe(false);
    expect(hasFreeCenter(3, false)).toBe(false);
    expect(freeCenterIndex(5, true)).toBe(12);
    expect(freeCenterIndex(3, true)).toBe(4);
    expect(freeCenterIndex(4, true)).toBe(-1);
    expect([
      termCellCount(5, true),
      termCellCount(5, false),
      termCellCount(4, true),
      termCellCount(3, true),
      termCellCount(3, false),
    ]).toEqual([24, 25, 16, 8, 9]);
  });

  it("throws pool_too_small if the pool cannot fill the card", () => {
    expect(() => generateCard(pool(23), 5, true, randomSeed())).toThrow(PoolTooSmallError);
    expect(() => generateCard(pool(24), 5, true, randomSeed())).not.toThrow();
    try {
      generateCard(pool(10), 4, false, randomSeed());
    } catch (e) {
      expect(e).toMatchObject({ message: "pool_too_small", need: 16, have: 10 });
    }
  });

  it("uses every term about equally often (χ² over 10,000 cards)", () => {
    const n = 40;
    const counts = new Map<string, number>();
    const firstCell = new Map<string, number>();
    const cards = 10_000;
    for (let i = 0; i < cards; i++) {
      const cells = generateCard(pool(n), 5, true, randomSeed());
      for (const c of cells) if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
      firstCell.set(cells[0] as string, (firstCell.get(cells[0] as string) ?? 0) + 1);
    }
    const chi2 = (observed: Map<string, number>, expected: number) =>
      pool(n).reduce((sum, t) => sum + ((observed.get(t) ?? 0) - expected) ** 2 / expected, 0);
    // 39 degrees of freedom: p = 0.001 at ≈ 72; tolerance is deliberately generous
    expect(chi2(counts, (cards * 24) / n)).toBeLessThan(100);
    expect(chi2(firstCell, cards / n)).toBeLessThan(100);
  });
});

describe("partialFisherYates", () => {
  it("returns k distinct items from the input without mutating it", () => {
    const items = pool(10);
    const copy = [...items];
    const picked = partialFisherYates(items, 4, sfc32([9, 8, 7, 6]));
    expect(picked).toHaveLength(4);
    expect(new Set(picked).size).toBe(4);
    for (const p of picked) expect(items).toContain(p);
    expect(items).toEqual(copy);
    expect(() => partialFisherYates(items, 11, sfc32([1, 1, 1, 1]))).toThrow();
  });
});
