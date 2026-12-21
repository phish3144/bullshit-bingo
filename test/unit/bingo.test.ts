import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { evaluate, freeMask, isCellInLine, lineCells, lineMasks, popcount, sameLine } from "../../src/shared/bingo";
import type { CardSize, Line } from "../../src/shared/model";

const SIZES: CardSize[] = [3, 4, 5];
const maskOf = (cells: number[]) => cells.reduce((m, c) => m | (1 << c), 0);

describe("popcount", () => {
  it("counts bits", () => {
    expect([0, 1, 3, 0b1011, (1 << 25) - 1].map(popcount)).toEqual([0, 1, 2, 3, 25]);
  });
});

describe("lineMasks", () => {
  for (const size of SIZES) {
    it(`has ${size} rows, ${size} columns and 2 diagonals for ${size}×${size}`, () => {
      const lines = lineMasks(size);
      expect(lines).toHaveLength(2 * size + 2);
      for (const { line, mask } of lines) {
        expect(popcount(mask)).toBe(size);
        expect(mask).toBe(maskOf(lineCells(line, size)));
      }
      expect(lineCells({ kind: "diag", index: 0 }, size)).toEqual(Array.from({ length: size }, (_, k) => k * size + k));
      expect(lineCells({ kind: "diag", index: 1 }, size)).toEqual(
        Array.from({ length: size }, (_, k) => k * size + size - 1 - k),
      );
      expect(lineCells({ kind: "col", index: 1 }, size)).toEqual(Array.from({ length: size }, (_, k) => k * size + 1));
    });
  }
});

describe("evaluate", () => {
  for (const size of SIZES) {
    it(`detects every single line on ${size}×${size} and nothing else`, () => {
      for (const { line } of lineMasks(size)) {
        const res = evaluate(maskOf(lineCells(line, size)), size, false);
        expect(res.completed).toEqual([line]);
        expect(res.toBingo).toBe(0);
      }
    });
  }

  it("counts the free field", () => {
    const row2WithoutCenter = maskOf([10, 11, 13, 14]);
    expect(evaluate(row2WithoutCenter, 5, true).completed).toEqual([{ kind: "row", index: 2 }]);
    expect(evaluate(row2WithoutCenter, 5, false).completed).toEqual([]);
    expect(freeMask(5, true)).toBe(1 << 12);
    expect(freeMask(4, true)).toBe(0);
    expect(freeMask(3, true)).toBe(1 << 4);
  });

  it("computes toBingo", () => {
    expect(evaluate(0, 5, true).toBingo).toBe(4);
    expect(evaluate(0, 5, false).toBingo).toBe(5);
    expect(evaluate(0, 4, true).toBingo).toBe(4);
    expect(evaluate(0, 3, true).toBingo).toBe(2);
    expect(evaluate(0, 3, false).toBingo).toBe(3);
    expect(evaluate(maskOf([0, 1, 2]), 5, true).toBingo).toBe(2);
    expect(evaluate(maskOf([0, 6, 18]), 5, true).toBingo).toBe(1); // diagonal 0 via the free field
  });

  it("has no false positives for scattered marks", () => {
    // every cell except one per row and column (a permutation) → no row/col complete; diagonals avoided
    const marks = (1 << 25) - 1 - maskOf([0, 9, 13, 16, 22]) - maskOf([4]);
    const res = evaluate(marks, 5, false);
    expect(res.completed.some((l) => l.kind === "row" || l.kind === "col")).toBe(false);
  });

  it("property: completed is non-empty ⇔ some line is fully marked; toBingo is the minimum of missing cells", () => {
    fc.assert(
      fc.property(fc.constantFrom<CardSize>(3, 4, 5), fc.boolean(), fc.nat(), (size, free, raw) => {
        const marks = raw % 2 ** (size * size);
        const res = evaluate(marks, size, free);
        const center = free && size % 2 === 1 ? (size * size - 1) / 2 : -1;
        const isMarked = (c: number) => c === center || (marks & (1 << c)) !== 0;
        const lines: Line[] = lineMasks(size).map((l) => l.line);
        const full = lines.filter((l) => lineCells(l, size).every(isMarked));
        const missing = Math.min(...lines.map((l) => lineCells(l, size).filter((c) => !isMarked(c)).length));
        expect(res.completed.length > 0).toBe(full.length > 0);
        expect(res.completed).toEqual(full);
        expect(res.toBingo).toBe(missing);
      }),
      { numRuns: 2000 },
    );
  });
});

describe("helpers", () => {
  it("isCellInLine / sameLine", () => {
    expect(isCellInLine(12, { kind: "diag", index: 1 }, 5)).toBe(true);
    expect(isCellInLine(13, { kind: "diag", index: 1 }, 5)).toBe(false);
    expect(sameLine({ kind: "row", index: 1 }, { kind: "row", index: 1 })).toBe(true);
    expect(sameLine({ kind: "row", index: 1 }, { kind: "col", index: 1 })).toBe(false);
  });
});
