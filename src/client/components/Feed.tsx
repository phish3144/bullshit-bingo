import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import type { FeedEvent } from "../../shared/model";
import { FEED_LIMIT_CLIENT } from "../../shared/protocol";
import { ago, formatElapsed, medal } from "../lib/format";
import type { RoomStore } from "../state/room-store";

/** Ticks every 30 s so "vor 3 Min." stays fresh. */
const now = signal(Date.now());
let ticking = 0;
function useNowTicker() {
  useEffect(() => {
    let t: ReturnType<typeof setInterval> | undefined;
    if (ticking++ === 0) t = setInterval(() => (now.value = Date.now()), 30_000);
    now.value = Date.now();
    return () => {
      if (--ticking === 0) clearInterval(t);
    };
  }, []);
}

const ICONS: Record<FeedEvent["type"], string> = {
  joined: "👋",
  left: "🚪",
  renamed: "✏️",
  marked: "🔴",
  unmarked: "↩️",
  bingo: "🎉",
  roundStarted: "🔄",
  roundEnded: "🏁",
  hostChanged: "👑",
  termsChanged: "📝",
};

const Q = ({ children }: { children: ComponentChildren }) => <q>{children}</q>;

/** Feed sentence. `myId` turns "Kevin hat" into "Du hast". */
export function FeedText({ ev, myId }: { ev: FeedEvent; myId: string | null }) {
  const isMe = "playerId" in ev && ev.playerId === myId;
  const who = (name: string) => <b>{isMe ? "Du" : name}</b>;
  const hat = isMe ? "hast" : "hat";
  switch (ev.type) {
    case "joined":
      return (
        <>
          {who(ev.name)} {isMe ? "bist" : "ist"} in der Halle
        </>
      );
    case "left":
      return ev.reason === "kicked" ? (
        <>
          {who(ev.name)} {isMe ? "wurdest" : "wurde"} vom Host entfernt
        </>
      ) : (
        <>
          {who(ev.name)} {hat} die Halle verlassen
        </>
      );
    case "renamed":
      return (
        <>
          <b>{ev.from}</b> heißt jetzt <b>{ev.to}</b>
        </>
      );
    case "marked":
      return (
        <>
          {who(ev.name)} {hat} <Q>{ev.termText}</Q> markiert
        </>
      );
    case "unmarked":
      return (
        <>
          {who(ev.name)} {hat} <Q>{ev.termText}</Q> zurückgenommen
        </>
      );
    case "bingo":
      return (
        <>
          {who(ev.name)} {hat} BINGO! Platz {ev.place} {medal(ev.place)}{" "}
          <span class="muted">nach {formatElapsed(ev.elapsedMs)}</span>
        </>
      );
    case "roundStarted":
      return <>Runde {ev.roundNo} läuft – neue Karten für alle!</>;
    case "roundEnded":
      return <>Runde {ev.roundNo} ist vorbei</>;
    case "hostChanged":
      return (
        <>
          <b>{ev.to === myId ? "Du" : ev.toName}</b> {ev.to === myId ? "bist" : "ist"} jetzt Host
          {ev.reason === "auto" ? " (automatisch)" : ""}
        </>
      );
    case "termsChanged":
      return <>Der Host hat die Begriffe geändert (gilt ab der nächsten Runde)</>;
  }
}

export function feedIcon(ev: FeedEvent): string {
  return ICONS[ev.type] ?? "•";
}

export function Feed({ store, limit = FEED_LIMIT_CLIENT }: { store: RoomStore; limit?: number }) {
  useNowTicker();
  const feed = store.feed.value;
  const myId = store.myId.value;
  const struck = new Set<number>();
  for (const e of feed) if (e.type === "unmarked" && e.refSeq !== null) struck.add(e.refSeq);
  const items = feed.slice(-limit).reverse();
  const t = now.value;
  return (
    <section class="board" aria-labelledby="feed-h">
      <div class="board-h">
        <h2 id="feed-h">Live-Ticker</h2>
        <span class="r">Ehrensystem 🤞</span>
      </div>
      {items.length === 0 ? (
        <p class="empty">Noch ist es still in der Halle …</p>
      ) : (
        <ol class="feed" data-testid="feed">
          {items.map((ev) => {
            const isStruck = ev.type === "marked" && struck.has(ev.seq);
            return (
              <li
                key={`${ev.seq}-${ev.type}`}
                class={`fi-${ev.type}${isStruck ? " struck" : ""}`}
                data-testid="feed-item"
              >
                <span class="ic" aria-hidden="true">
                  {feedIcon(ev)}
                </span>
                <span class="tx">
                  {isStruck ? (
                    <s>
                      <FeedText ev={ev} myId={myId} />
                      <span class="sr"> (zurückgenommen)</span>
                    </s>
                  ) : (
                    <FeedText ev={ev} myId={myId} />
                  )}
                  <span class="t">{ago(ev.ts, t)}</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** One-line LIVE ticker under the header: the newest feed entry. */
export function Ticker({ store }: { store: RoomStore }) {
  const feed = store.feed.value;
  const last = feed[feed.length - 1];
  return (
    <div class="ticker">
      <span class="live">LIVE</span>
      <span class="ticker-text" key={last ? `${last.seq}-${last.type}` : "none"} data-testid="ticker">
        {last ? <FeedText ev={last} myId={store.myId.value} /> : "Willkommen in der Halle!"}
      </span>
    </div>
  );
}
