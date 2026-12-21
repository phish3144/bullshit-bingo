import { useEffect, useRef } from "preact/hooks";
import { confetti, stopConfetti } from "../lib/confetti";
import { formatElapsed, medal } from "../lib/format";
import { loudEffects } from "../prefs";
import type { RoomStore } from "../state/room-store";
import { BingoBalls } from "./Sign";

/**
 * BINGO announcement for everyone (~3 s). Non-modal: it never blocks marking.
 * Any click/tap or Esc dismisses it; clicks still reach the card underneath.
 */
export function BingoOverlay({ store }: { store: RoomStore }) {
  const a = store.announcement.value;
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!a) return;
    if (a.isMe && a.loud && loudEffects()) confetti();
    const dismiss = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      store.dismissAnnouncement();
    };
    // attach after the current event loop so the click that caused the bingo does not dismiss it
    const t = setTimeout(() => {
      document.addEventListener("pointerdown", dismiss, true);
      document.addEventListener("keydown", dismiss, true);
    }, 300);
    return () => {
      clearTimeout(t);
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("keydown", dismiss, true);
    };
  }, [a?.key]);

  useEffect(() => () => stopConfetti(), []);

  if (!a) return null;
  const { winner, isMe } = a;
  const podium = store.winners.value.slice(0, 3);
  const myId = store.myId.value;
  return (
    <div class={`bingo-ov${a.loud ? " loud" : ""}${isMe ? " mine" : ""}`} data-testid="bingo-announcement">
      {a.loud && <div class="burst" aria-hidden="true" />}
      <div class="bingo-in" ref={boxRef}>
        <BingoBalls class="balls" />
        <p class="place">
          {isMe ? `Platz ${winner.place}` : `${winner.name} – Platz ${winner.place}`}{" "}
          <span aria-hidden="true">{medal(winner.place)}</span>
        </p>
        <p class="sub">
          {isMe ? (
            <>
              <b class="you-are">Du bist {winner.place}.!</b> {a.lineText} komplett nach{" "}
              {formatElapsed(winner.elapsedMs)}.
            </>
          ) : (
            <>hat BINGO! Nach {formatElapsed(winner.elapsedMs)}.</>
          )}{" "}
          Die Runde läuft weiter.
        </p>
        {podium.length > 1 && (
          <p class="podium">
            {podium.map((w) => (
              <span key={w.playerId} class={w.playerId === myId ? "me" : ""}>
                {medal(w.place)} {w.playerId === myId ? "Du" : w.name}
              </span>
            ))}
          </p>
        )}
        <button type="button" class="btn ghost sm" onClick={() => store.dismissAnnouncement()}>
          Weiterspielen
        </button>
      </div>
    </div>
  );
}
