import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { fitAll } from "../lib/fit";
import { hyphenate } from "../lib/hyphenate";
import { hasBit } from "../lib/lines";
import type { RoomStore } from "../state/room-store";
import { BingoBalls } from "./Sign";

function lenClass(text: string): string {
  const n = text.length;
  return n <= 9 ? "" : n <= 17 ? "l2" : n <= 27 ? "l3" : "l4";
}

/** Next focusable cell index in a direction, skipping the free field. */
function step(from: number, dr: number, dc: number, size: number, free: number): number {
  let r = Math.floor(from / size);
  let c = from % size;
  for (;;) {
    r += dr;
    c += dc;
    if (r < 0 || r >= size || c < 0 || c >= size) return from;
    const i = r * size + c;
    if (i !== free) return i;
  }
}

export function BingoCard({ store, shakeKey }: { store: RoomStore; shakeKey: number }) {
  const card = store.card.value;
  const size = store.cardSize.value;
  const free = store.freeCell.value;
  const win = store.winCells.value;
  const online = store.online.value;
  const stamp = store.stampCell.value;
  const gridRef = useRef<HTMLDivElement>(null);
  const ticketRef = useRef<HTMLDivElement>(null);
  const firstCell = free === 0 ? 1 : 0;
  const [focusIdx, setFocusIdx] = useState(firstCell);

  const texts = useMemo(() => card?.cells.map((c) => (c ? hyphenate(c.text) : null)) ?? [], [card?.cells]);

  // Fit text after the cells change, when fonts arrive and when the card is resized.
  useLayoutEffect(() => fitAll(gridRef.current), [texts, size]);
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    let raf = 0;
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => fitAll(grid));
    };
    const ro = new ResizeObserver(schedule);
    ro.observe(grid);
    void document.fonts?.ready.then(schedule);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  // Shake the ticket on the own BINGO (CSS disables it under Pssst/reduced motion).
  useEffect(() => {
    const t = ticketRef.current;
    if (!shakeKey || !t) return;
    t.classList.remove("shake");
    void t.offsetWidth;
    t.classList.add("shake");
  }, [shakeKey]);

  if (!card) return null;

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    const idx = Number(target.dataset.i);
    if (Number.isNaN(idx)) return;
    let next = idx;
    switch (e.key) {
      case "ArrowRight":
        next = step(idx, 0, 1, size, free);
        break;
      case "ArrowLeft":
        next = step(idx, 0, -1, size, free);
        break;
      case "ArrowDown":
        next = step(idx, 1, 0, size, free);
        break;
      case "ArrowUp":
        next = step(idx, -1, 0, size, free);
        break;
      case "Home":
        next = Math.floor(idx / size) * size;
        if (next === free) next++;
        break;
      case "End":
        next = Math.floor(idx / size) * size + size - 1;
        if (next === free) next--;
        break;
      default:
        return;
    }
    e.preventDefault();
    setFocusIdx(next);
    gridRef.current?.querySelector<HTMLElement>(`[data-i="${next}"]`)?.focus();
  };

  return (
    <div class={`ticket n${size}`} ref={ticketRef} data-testid="card" data-size={size}>
      <BingoBalls class={`bhead${size === 5 ? " cols" : ""}`} />
      <div
        class="grid"
        ref={gridRef}
        role="group"
        aria-label={`Deine Bingokarte, ${size} mal ${size} Felder. Pfeiltasten zum Bewegen, Leertaste zum Markieren.`}
        style={{ "--n": String(size) }}
        onKeyDown={onKeyDown}
      >
        {card.cells.map((c, i) => {
          if (c === null) {
            const winFree = win.has(i);
            return (
              <div
                key={`free-${i}`}
                class={`cell free${winFree ? " w" : ""}`}
                role="img"
                aria-label="Freifeld: Bullshitfreie Zone"
                data-testid={`cell-${i}`}
              >
                <span class="txt">
                  <span>
                    <span class="star">★ </span>FREI<span class="star"> ★</span>
                    <small>{"Bullshit\u00ADfreie Zone"}</small>
                  </span>
                </span>
              </div>
            );
          }
          const marked = hasBit(card.marks, i);
          const locked = marked && win.has(i);
          const cls = [
            "cell",
            lenClass(c.text),
            marked && "m",
            locked && "w",
            marked && stamp?.cell === i && "stamp",
            !online && "paused",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <button
              key={`${c.id}-${i}`}
              type="button"
              class={cls}
              data-i={i}
              data-testid={`cell-${i}`}
              data-term-id={c.id}
              data-marked={marked ? "true" : "false"}
              aria-pressed={marked}
              aria-label={locked ? `${c.text} (Gewinnlinie, gesperrt)` : c.text}
              aria-disabled={!online || locked ? "true" : undefined}
              tabIndex={i === focusIdx ? 0 : -1}
              onFocus={() => setFocusIdx(i)}
              onClick={() => store.toggleCell(i)}
            >
              <span class="txt">
                <span lang="de">{texts[i]}</span>
              </span>
              {marked && (
                <span class="tick" aria-hidden="true">
                  {locked ? "★" : "✓"}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
