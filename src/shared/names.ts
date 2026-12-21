// Display names: normalisation, validation, uniqueness key and auto-suffix. See docs/PLAN.md §6.1.
// The random name generator lives in namegen.ts. The text helpers here are also used for terms and titles.

export const NAME_MIN_LENGTH = 2;
export const NAME_MAX_LENGTH = 32; // graphemes
export const MAX_COMBINING_PER_BASE = 2;

// ---------- generic text helpers ----------

const segmenter: { segment(s: string): Iterable<unknown> } | null =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("de", { granularity: "grapheme" })
    : null;

/** Number of user-perceived characters (Intl.Segmenter, fallback: code points). */
export function graphemeCount(s: string): number {
  if (segmenter) {
    let n = 0;
    for (const _ of segmenter.segment(s)) n++;
    return n;
  }
  return [...s].length;
}

/** Splits into graphemes (fallback: code points). */
export function graphemes(s: string): string[] {
  if (segmenter) {
    const out: string[] = [];
    for (const seg of segmenter.segment(s)) out.push((seg as { segment: string }).segment);
    return out;
  }
  return [...s];
}

/**
 * Unicode clean-up shared by names, terms and titles:
 * NFKC, remove format characters (zero-width U+200B–U+200F, U+2060, U+FEFF, bidi overrides U+202A–U+202E,
 * U+2066–U+2069, soft hyphen …), turn any whitespace incl. line breaks into a single space, drop remaining
 * control characters, trim.
 */
export function sanitizeText(input: string): string {
  let s = input.normalize("NFKC");
  s = s.replace(/\p{Cf}/gu, "");
  s = s.replace(/\s+/gu, " ");
  s = s.replace(/\p{Cc}/gu, "");
  s = s.replace(/ {2,}/g, " ").trim();
  return s.normalize("NFKC");
}

/** True if any base character carries more than `max` combining marks ("Zalgo"). */
export function hasZalgo(s: string, max = MAX_COMBINING_PER_BASE): boolean {
  let run = 0;
  for (const ch of s) {
    if (/\p{M}/u.test(ch)) {
      run++;
      if (run > max) return true;
    } else run = 0;
  }
  return false;
}

/** Comparison key: NFKC → lower case (de) → ß→ss → drop whitespace, punctuation and variation selectors. */
export function textKey(s: string): string {
  return s
    .normalize("NFKC")
    .toLocaleLowerCase("de")
    .replace(/ß/g, "ss")
    .replace(/[\s\p{P}]|\uFE0E|\uFE0F/gu, "");
}

// ---------- names ----------

/** Letters of any script, digits, space, `- _ . ' ! ? &` and emoji; combining marks are checked separately (Zalgo). */
const NAME_ALLOWED = /^[\p{L}\p{N}\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator} \-_.'!?&]*$/u;
const COMBINING_MARKS = /\p{M}/gu;

export type NameProblem = "empty" | "too_short" | "too_long" | "chars" | "zalgo" | "no_key";

export type NameCheck = { ok: true; name: string; key: string } | { ok: false; problem: NameProblem; message: string };

export const NAME_PROBLEM_MESSAGES: Record<NameProblem, string> = {
  empty: "Bitte gib einen Namen ein.",
  too_short: `Der Name muss mindestens ${NAME_MIN_LENGTH} Zeichen haben.`,
  too_long: `Der Name darf höchstens ${NAME_MAX_LENGTH} Zeichen haben.`,
  chars: "Erlaubt sind Buchstaben, Ziffern, Leerzeichen, Emoji und - _ . ' ! ? &",
  zalgo: "Zu viele Akzente auf einem Zeichen.",
  no_key: "Der Name braucht mindestens einen Buchstaben, eine Ziffer oder ein Emoji.",
};

/** Normalised name: sanitizeText + typographic apostrophes → '. */
export function normalizeName(input: string): string {
  return sanitizeText(input.replace(/[\u2018\u2019\u02BC]/g, "'"));
}

export function nameKey(name: string): string {
  return textKey(name);
}

export function validateName(input: string): NameCheck {
  const name = normalizeName(input);
  const fail = (problem: NameProblem): NameCheck => ({ ok: false, problem, message: NAME_PROBLEM_MESSAGES[problem] });
  if (name.length === 0) return fail("empty");
  if (hasZalgo(name)) return fail("zalgo");
  if (!NAME_ALLOWED.test(name.replace(COMBINING_MARKS, ""))) return fail("chars");
  const len = graphemeCount(name);
  if (len < NAME_MIN_LENGTH) return fail("too_short");
  if (len > NAME_MAX_LENGTH) return fail("too_long");
  const key = nameKey(name);
  if (key.length === 0) return fail("no_key");
  return { ok: true, name, key };
}

/** "Kevin" + 2 → "Kevin 2"; shortens the base so the result stays within NAME_MAX_LENGTH graphemes. */
export function suffixName(name: string, n: number): string {
  const suffix = ` ${n}`;
  const room = NAME_MAX_LENGTH - suffix.length;
  const g = graphemes(name);
  const base = g.length > room ? g.slice(0, room).join("").trimEnd() : name;
  return `${base}${suffix}`;
}

/**
 * Returns the name itself if its key is free, otherwise the first free "Name 2", "Name 3", ….
 * `isTaken` receives a nameKey.
 */
export function uniqueName(
  name: string,
  isTaken: (key: string) => boolean,
): { name: string; key: string; adjusted: boolean } {
  const key = nameKey(name);
  if (!isTaken(key)) return { name, key, adjusted: false };
  for (let n = 2; n < 10_000; n++) {
    const candidate = suffixName(name, n);
    const k = nameKey(candidate);
    if (!isTaken(k)) return { name: candidate, key: k, adjusted: true };
  }
  throw new Error("no free name");
}
