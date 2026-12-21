import { assertiveMessage, dismissToast, politeMessage, toasts } from "../state/ui";

export function Toasts() {
  return (
    <div class="toasts" role="status" aria-live="polite" data-testid="toasts">
      {toasts.value.map((t) => (
        <div
          key={t.id}
          class={`toast ${t.tone}`}
          aria-hidden={t.tone === "bingo" ? "true" : undefined}
          onClick={() => dismissToast(t.id)}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}

/** Screen-reader announcements (BINGO, round changes). Visually hidden. */
export function LiveRegions() {
  return (
    <>
      <div class="sr" aria-live="polite" data-testid="live-polite">
        {politeMessage.value}
      </div>
      <div class="sr" aria-live="assertive" data-testid="live-assertive">
        {assertiveMessage.value}
      </div>
    </>
  );
}
