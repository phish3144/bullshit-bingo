// Shrinks cell text until it fits (docs/PLAN.md §4.1: 5×5 must fit on 360 px, terms ≤ 48 chars).
// Base sizes come from CSS (by length class); this only steps down from there.
//   Phase 1: no hyphenation (`.nohy` → hyphens:none), shrink down to ~80 % of the base size.
//            Short words like "Learnings" should rather get a bit smaller than be split.
//   Phase 2: allow hyphenation (soft hyphens + hyphens:auto) and shrink down to MIN_PX.
//   Phase 3: pathological terms (one 45-letter compound on a 360 px phone) may go down to TINY_PX.
//   Phase 4: still too big → additionally break anywhere (`.brk`) at TINY_PX.

const MIN_PX = 9;
const TINY_PX = 7.5;
const NO_HYPHEN_FLOOR_PX = 10.5;
const NO_HYPHEN_FLOOR_RATIO = 0.8;

function fits(box: HTMLElement, span: HTMLElement): boolean {
  const cs = getComputedStyle(box);
  const innerH = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  return span.offsetHeight <= innerH + 0.5 && span.scrollWidth <= span.clientWidth + 1;
}

/** Largest font size in [lo, hi] at which the text fits, or null if not even `lo` fits. */
function largestFitting(box: HTMLElement, span: HTMLElement, lo: number, hi: number): number | null {
  span.style.fontSize = `${hi}px`;
  if (fits(box, span)) return hi;
  span.style.fontSize = `${lo}px`;
  if (!fits(box, span)) return null;
  while (hi - lo > 0.25) {
    const mid = (lo + hi) / 2;
    span.style.fontSize = `${mid}px`;
    if (fits(box, span)) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo * 4) / 4;
}

export function fitCell(cell: HTMLElement): void {
  const box = cell.querySelector<HTMLElement>(".txt");
  const span = box?.firstElementChild as HTMLElement | null;
  if (!box || !span || box.clientHeight === 0) return;
  span.style.fontSize = "";
  span.classList.remove("brk");
  span.classList.add("nohy");
  const max = parseFloat(getComputedStyle(span).fontSize);
  if (fits(box, span)) return;
  const floor = Math.max(NO_HYPHEN_FLOOR_PX, max * NO_HYPHEN_FLOOR_RATIO);
  let size = floor < max ? largestFitting(box, span, floor, max) : null;
  if (size === null) {
    span.classList.remove("nohy");
    size = largestFitting(box, span, MIN_PX, max);
  }
  if (size === null) size = largestFitting(box, span, TINY_PX, MIN_PX);
  if (size === null) {
    span.classList.add("brk");
    size = TINY_PX;
  }
  span.style.fontSize = `${size}px`;
}

export function fitAll(root: HTMLElement | null): void {
  if (!root) return;
  for (const el of root.querySelectorAll<HTMLElement>(".cell:not(.free)")) fitCell(el);
}
