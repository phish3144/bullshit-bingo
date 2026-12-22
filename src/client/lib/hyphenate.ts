// Inserts soft hyphens (U+00AD) into long German words so card cells can break them nicely.
// `hyphens: auto` alone is unreliable (Chromium on Linux/Windows often lacks German dictionaries).
// This is a small heuristic, not a full hyphenation algorithm: it splits between vowel nuclei and
// keeps common German onsets together ("Bild-schirm", "Band-brei-te", "Rück-spra-che").

const SHY = "\u00AD";
const VOWELS = new Set([..."aeiouäöüy"]);
const UNITS = ["sch", "ch", "ck", "ph", "th"];
const ONSETS = new Set([
  "bl",
  "br",
  "dr",
  "fl",
  "fr",
  "gl",
  "gr",
  "kl",
  "kr",
  "pl",
  "pr",
  "tr",
  "zw",
  "pf",
  "kn",
  "wr",
  "schl",
  "schr",
  "schw",
  "schm",
  "schn",
  "spr",
  "str",
  "spl",
]);
const MIN_WORD = 7;
const MIN_EDGE = 2;

// Words the heuristic splits wrongly, mostly English loanwords from the default list ("Ow-ners-hip").
// Keys are lowercase; "-" marks a break.
const EXCEPTIONS = new Map<string, string>([
  ["ownership", "owner-ship"],
  ["workshop", "work-shop"],
  ["offline", "off-line"],
  ["online", "on-line"],
  ["stakeholder", "stake-hol-der"],
  ["rückkopplung", "rück-kopp-lung"],
  ["practice", "prac-tice"],
  ["picture", "pic-ture"],
  ["learnings", "learn-ings"],
]);

function applyPattern(word: string, pattern: string): string {
  let out = "";
  let j = 0;
  for (const ch of pattern) out += ch === "-" ? SHY : word[j++];
  return out;
}

function splitUnits(cons: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < cons.length) {
    const u = UNITS.find((x) => cons.startsWith(x, i));
    if (u) {
      out.push(u);
      i += u.length;
    } else {
      out.push(cons[i]!);
      i++;
    }
  }
  return out;
}

function hyphenateWord(word: string): string {
  if (word.length < MIN_WORD) return word;
  const lower = word.toLocaleLowerCase("de");
  const exception = EXCEPTIONS.get(lower);
  if (exception && exception.replaceAll("-", "").length === word.length) return applyPattern(word, exception);
  const isV = (i: number) => VOWELS.has(lower[i]!);
  // positions (indices into word) where a soft hyphen goes before the char
  const breaks: number[] = [];
  let i = 0;
  // skip to first vowel nucleus
  while (i < lower.length && !isV(i)) i++;
  while (i < lower.length) {
    // consume vowel nucleus
    while (i < lower.length && isV(i)) i++;
    const consStart = i;
    while (i < lower.length && !isV(i)) i++;
    if (i >= lower.length) break; // trailing consonants: no further syllable
    const cons = lower.slice(consStart, i);
    if (cons.length === 0) continue;
    if (!/^[a-zß]+$/.test(cons)) continue; // digits, apostrophes etc.: leave alone
    const units = splitUnits(cons);
    // onset of next syllable: longest valid onset from the end (at least one unit)
    let onsetUnits = 1;
    for (let k = Math.min(3, units.length); k >= 2; k--) {
      if (ONSETS.has(units.slice(-k).join(""))) {
        onsetUnits = k;
        break;
      }
    }
    const onsetLen = units.slice(-onsetUnits).join("").length;
    const pos = i - onsetLen;
    if (pos >= MIN_EDGE && word.length - pos >= MIN_EDGE) breaks.push(pos);
  }
  if (breaks.length === 0) return word;
  let out = "";
  let last = 0;
  for (const b of breaks) {
    out += word.slice(last, b) + SHY;
    last = b;
  }
  return out + word.slice(last);
}

/** Adds soft hyphens to every long word of `text`. Existing hyphens split words first. */
export function hyphenate(text: string): string {
  return text.replace(/[\p{L}]+/gu, (w) => hyphenateWord(w));
}

export function stripSoftHyphens(text: string): string {
  return text.replace(/\u00AD/g, "");
}
