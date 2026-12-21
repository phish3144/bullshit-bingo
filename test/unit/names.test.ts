import { describe, expect, it } from "vitest";
import {
  graphemeCount,
  hasZalgo,
  NAME_MAX_LENGTH,
  nameKey,
  normalizeName,
  sanitizeText,
  suffixName,
  uniqueName,
  validateName,
} from "../../src/shared/names";

const ok = (input: string) => {
  const r = validateName(input);
  if (!r.ok) throw new Error(`expected ${JSON.stringify(input)} to be valid: ${r.problem}`);
  return r;
};
const problem = (input: string) => {
  const r = validateName(input);
  return r.ok ? null : r.problem;
};

describe("sanitizeText / normalizeName", () => {
  it("applies NFKC", () => {
    expect(normalizeName("Ｋｅｖｉｎ")).toBe("Kevin");
    expect(normalizeName("ﬁx")).toBe("fix");
    expect(normalizeName("e\u0301")).toBe("é");
  });

  it("removes zero-width, bidi and other format/control characters", () => {
    expect(sanitizeText("Ke\u200Bv\u200Ci\u200Dn\u200E\u200F")).toBe("Kevin");
    expect(sanitizeText("\u202EKevin\u202C\u2066x\u2069")).toBe("Kevinx");
    expect(sanitizeText("\uFEFFAn\u2060na\u00AD")).toBe("Anna");
    expect(sanitizeText("A\u0007B\u0000C")).toBe("ABC");
  });

  it("trims and collapses whitespace incl. line breaks", () => {
    expect(sanitizeText("  Agile \t\n  Ameise  ")).toBe("Agile Ameise");
    expect(sanitizeText("a\u00A0\u3000b")).toBe("a b");
  });

  it("maps typographic apostrophes in names", () => {
    expect(ok("O’Brien").name).toBe("O'Brien");
  });
});

describe("validateName", () => {
  it("accepts letters of all scripts, digits, allowed punctuation and emoji", () => {
    for (const n of [
      "Kevin",
      "Anna-Lena",
      "Dr. Müller",
      "R2-D2 & C-3PO!",
      "Ωmega",
      "李小龙",
      "Hans_Peter?",
      "Kevin 🐧",
      "👍🏽 Daumen",
      "🇩🇪 Fan",
    ]) {
      ok(n);
    }
  });

  it("rejects other characters", () => {
    expect(problem("<script>")).toBe("chars");
    expect(problem("a/b")).toBe("chars");
    expect(problem("50%")).toBe("chars");
  });

  it("rejects Zalgo (more than 2 combining marks per base)", () => {
    expect(problem("K\u0336\u0337\u0338evin")).toBe("zalgo");
    expect(ok("K\u0336\u0337evin").name).toBe("K\u0336\u0337evin");
    expect(hasZalgo("a\u0300\u0301")).toBe(false);
    expect(hasZalgo("a\u0300\u0301\u0302")).toBe(true);
  });

  it("enforces 2–32 graphemes", () => {
    expect(problem("")).toBe("empty");
    expect(problem("   ")).toBe("empty");
    expect(problem("A")).toBe("too_short");
    ok("Ab");
    ok("x".repeat(NAME_MAX_LENGTH));
    expect(problem("x".repeat(NAME_MAX_LENGTH + 1))).toBe("too_long");
    // 32 emoji = 64 UTF-16 code units, but 32 graphemes
    ok("🐧".repeat(32));
    expect(problem("🐧".repeat(33))).toBe("too_long");
    expect(graphemeCount("👍🏽🇩🇪e\u0301")).toBe(3);
  });

  it("needs at least one letter, digit or emoji", () => {
    expect(problem("!!")).toBe("no_key");
    expect(problem("- -")).toBe("no_key");
  });

  it("returns a German message", () => {
    const r = validateName("A");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toBe("Der Name muss mindestens 2 Zeichen haben.");
  });
});

describe("nameKey", () => {
  it("makes Kevin, 'kevin ' and K.evin collide", () => {
    const keys = ["Kevin", "kevin ", "K.evin", "KEVIN!", "Ke vin"].map((n) => nameKey(normalizeName(n)));
    expect(new Set(keys)).toEqual(new Set(["kevin"]));
  });

  it("folds ß/ẞ to ss and NFKC forms", () => {
    expect(nameKey("Straße")).toBe(nameKey("STRASSE"));
    expect(nameKey("GROẞ")).toBe("gross");
    expect(nameKey("Ｋｅｖｉｎ")).toBe("kevin");
  });

  it("keeps emoji apart and ignores variation selectors", () => {
    expect(nameKey("🐧")).not.toBe(nameKey("🦊"));
    expect(nameKey("❤️ Fan")).toBe(nameKey("❤ Fan"));
    expect(nameKey("Müller")).not.toBe(nameKey("Muller"));
  });
});

describe("suffixes", () => {
  it("Kevin → Kevin 2 → Kevin 3", () => {
    const taken = new Set<string>();
    const add = (n: string) => {
      const u = uniqueName(n, (k) => taken.has(k));
      taken.add(u.key);
      return u;
    };
    expect(add("Kevin")).toEqual({ name: "Kevin", key: "kevin", adjusted: false });
    expect(add("kevin")).toEqual({ name: "kevin 2", key: "kevin2", adjusted: true });
    expect(add("Kevin")).toEqual({ name: "Kevin 3", key: "kevin3", adjusted: true });
  });

  it("skips suffixes that collide with real names", () => {
    const taken = new Set(["kevin", "kevin2"]);
    expect(uniqueName("Kevin", (k) => taken.has(k)).name).toBe("Kevin 3");
  });

  it("shortens long names so the result stays within 32 graphemes", () => {
    const long = "Crossfunktionaler Tintenfisch!!"; // 31
    const s = suffixName(long, 12);
    expect(graphemeCount(s)).toBeLessThanOrEqual(NAME_MAX_LENGTH);
    expect(s.endsWith(" 12")).toBe(true);
    expect(validateName(suffixName("🐧".repeat(32), 2)).ok).toBe(true);
  });
});
