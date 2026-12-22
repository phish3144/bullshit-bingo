import { describe, expect, it } from "vitest";
import { ACTIVE_DEFAULT_TERMS, DEFAULT_TERMS } from "../../src/shared/data/default-terms.de";
import {
  MAX_CUSTOM_TERMS,
  minPoolSize,
  normalizeTerm,
  poolTooSmallMessage,
  RECOMMENDED_POOL,
  TERM_MAX_LENGTH,
  termKey,
  validateTerm,
} from "../../src/shared/terms";

describe("termKey", () => {
  it("ignores case, punctuation, whitespace and ß", () => {
    expect(termKey("Lass uns das offline besprechen!")).toBe(termKey("lass uns das Offline besprechen"));
    expect(termKey("„Kurz syncen“")).toBe(termKey("Kurz syncen"));
    expect(termKey("Win-win-Situation")).toBe(termKey("WinWin Situation"));
    expect(termKey("Maßnahme")).toBe(termKey("MASSNAHME"));
    expect(termKey("Synergie")).not.toBe(termKey("Synergien"));
  });

  it("dedupes a list (first one wins)", () => {
    const input = ["Quick Win", "quick-win", "Deep Dive", "QUICK WIN!"];
    const seen = new Set<string>();
    const kept = input.filter((t) => !seen.has(termKey(t)) && seen.add(termKey(t)));
    expect(kept).toEqual(["Quick Win", "Deep Dive"]);
  });
});

describe("validateTerm", () => {
  it("normalises like names (without the emoji restriction)", () => {
    expect(validateTerm("  Das ist ein\u200B   Prio-1-Thema ")).toMatchObject({
      ok: true,
      text: "Das ist ein Prio-1-Thema",
    });
    expect(validateTerm("„Am Ende des Tages …“ ☕")).toMatchObject({ ok: true });
    expect(normalizeTerm("\u202Eabc")).toBe("abc");
    expect(normalizeTerm("Kurz zum Kontext …")).toBe("Kurz zum Kontext ..."); // NFKC; defaults are stored verbatim
  });

  it("enforces 2–48 characters", () => {
    expect(validateTerm("A")).toMatchObject({ ok: false, problem: "too_short" });
    expect(validateTerm("AB")).toMatchObject({ ok: true });
    expect(validateTerm("x".repeat(TERM_MAX_LENGTH))).toMatchObject({ ok: true });
    const long = validateTerm("x".repeat(TERM_MAX_LENGTH + 1));
    expect(long).toMatchObject({ ok: false, problem: "too_long" });
    if (!long.ok) expect(long.message).toContain("höchstens 48 Zeichen");
  });

  it("rejects Zalgo and punctuation-only terms", () => {
    expect(validateTerm("Z\u0336\u0337\u0338algo")).toMatchObject({ ok: false, problem: "zalgo" });
    expect(validateTerm("?!")).toMatchObject({ ok: false, problem: "no_key" });
  });
});

describe("default list", () => {
  it("has valid, unique terms and ids", () => {
    expect(ACTIVE_DEFAULT_TERMS.length).toBe(100);
    expect(new Set(DEFAULT_TERMS.map((t) => t.id)).size).toBe(DEFAULT_TERMS.length);
    const keys = new Set<string>();
    for (const t of DEFAULT_TERMS) {
      const r = validateTerm(t.text);
      expect(r.ok, t.text).toBe(true);
      if (r.ok) keys.add(r.key);
    }
    expect(keys.size).toBe(DEFAULT_TERMS.length);
  });

  it("alone satisfies every recommended pool size", () => {
    for (const size of [3, 4, 5] as const)
      expect(ACTIVE_DEFAULT_TERMS.length).toBeGreaterThanOrEqual(RECOMMENDED_POOL[size]);
  });
});

describe("pool sizes (§7.4)", () => {
  it("hard minimum = term cells per card", () => {
    expect(minPoolSize(5, true)).toBe(24);
    expect(minPoolSize(5, false)).toBe(25);
    expect(minPoolSize(4, true)).toBe(16);
    expect(minPoolSize(4, false)).toBe(16);
    expect(minPoolSize(3, true)).toBe(8);
    expect(minPoolSize(3, false)).toBe(9);
    expect(MAX_CUSTOM_TERMS).toBe(100);
  });

  it("explains the problem in German", () => {
    expect(poolTooSmallMessage(5, true, 20)).toBe("Für 5×5 braucht es mindestens 24 aktive Begriffe (aktuell 20).");
  });
});
