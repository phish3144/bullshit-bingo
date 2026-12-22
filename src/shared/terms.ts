// Term pool rules: normalisation, dedupe key, length limits, pool sizes. See docs/PLAN.md §7.
import { termCellCount } from "./card";
import type { CardSize } from "./model";
import { graphemeCount, hasZalgo, sanitizeText, textKey } from "./names";

export const TERM_MIN_LENGTH = 2;
export const TERM_MAX_LENGTH = 48; // graphemes
export const MAX_CUSTOM_TERMS = 100;
export const MAX_POOL_TERMS = 250; // per room: up to MAX_GLOBAL_ACTIVE_TERMS defaults + MAX_CUSTOM_TERMS own terms
export const MAX_GLOBAL_ACTIVE_TERMS = 150; // admin-maintained default list, enabled terms

/** Recommended pool size per card size (UI shows a warning below). */
export const RECOMMENDED_POOL: Record<CardSize, number> = { 5: 40, 4: 28, 3: 18 };

/** Hard minimum = number of term cells on one card (§7.4). */
export function minPoolSize(size: CardSize, freeCenter: boolean): number {
  return termCellCount(size, freeCenter);
}

export function normalizeTerm(input: string): string {
  return sanitizeText(input);
}

/** Dedupe key: NFKC → lower (de) → ß→ss → punctuation and whitespace removed. */
export function termKey(text: string): string {
  return textKey(text);
}

export type TermProblem = "too_short" | "too_long" | "zalgo" | "no_key";

export type TermCheck =
  { ok: true; text: string; key: string } | { ok: false; problem: TermProblem; text: string; message: string };

export function termProblemMessage(problem: TermProblem, text: string): string {
  const shown = text.length > 0 ? `„${text}“` : "Ein leerer Begriff";
  switch (problem) {
    case "too_short":
      return `${shown} ist zu kurz (mindestens ${TERM_MIN_LENGTH} Zeichen).`;
    case "too_long":
      return `${shown} ist zu lang (höchstens ${TERM_MAX_LENGTH} Zeichen).`;
    case "zalgo":
      return `${shown} hat zu viele Akzente auf einem Zeichen.`;
    case "no_key":
      return `${shown} braucht mindestens einen Buchstaben oder eine Ziffer.`;
  }
}

export function validateTerm(input: string): TermCheck {
  const text = normalizeTerm(input);
  const fail = (problem: TermProblem): TermCheck => ({
    ok: false,
    problem,
    text,
    message: termProblemMessage(problem, text),
  });
  const len = graphemeCount(text);
  if (len < TERM_MIN_LENGTH) return fail("too_short");
  if (len > TERM_MAX_LENGTH) return fail("too_long");
  if (hasZalgo(text)) return fail("zalgo");
  const key = termKey(text);
  if (key.length === 0) return fail("no_key");
  return { ok: true, text, key };
}

export function duplicateTermMessage(text: string): string {
  return `„${text}“ steht schon drin.`;
}

export function poolTooSmallMessage(size: CardSize, freeCenter: boolean, have: number): string {
  const need = minPoolSize(size, freeCenter);
  return `Für ${size}×${size} braucht es mindestens ${need} aktive Begriffe (aktuell ${have}).`;
}
