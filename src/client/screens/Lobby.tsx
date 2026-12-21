import { Feed } from "../components/Feed";
import { Board } from "../components/Players";
import { LedCode, ShareBox } from "../components/ShareBox";
import { cellsNeeded } from "../lib/terms";
import type { RoomStore } from "../state/room-store";

export function Lobby({ store }: { store: RoomStore }) {
  const room = store.room.value!;
  const isHost = store.isHost.value;
  const host = store.players.value.find((p) => p.id === room.hostId);
  const { cardSize, freeCenter } = room.settings;
  const free = freeCenter && cardSize % 2 === 1;
  const need = cellsNeeded(cardSize, free);
  return (
    <main class="lobby" data-testid="lobby">
      <section class="box lobby-main" aria-labelledby="lobby-h">
        <h1 id="lobby-h">{room.title ?? (isHost ? "Dein Raum ist offen!" : "Gleich geht's los!")}</h1>
        <p class="note">Raumcode</p>
        <LedCode code={store.code} />
        <ShareBox code={store.code} />
        <p class="note settings">
          {cardSize}×{cardSize}
          {free ? " · Freifeld in der Mitte" : ""} · {room.termCount} Begriffe im Topf
          {room.termCount < need ? ` (zu wenige, mind. ${need})` : ""}
        </p>
        {isHost ? (
          <>
            <button
              type="button"
              class="btn pink big"
              data-testid="start-round"
              disabled={!store.online.value}
              onClick={() => void store.run({ t: "host:start" })}
            >
              Runde starten 🎰
            </button>
            <p class="note">
              Tipp: Erst starten, wenn alle drin sind – wer später kommt, kriegt aber auch sofort eine Karte.
            </p>
          </>
        ) : (
          <p class="waiting" data-testid="waiting-for-host">
            Warte auf den Host <span class="dots" aria-hidden="true" />
            {host ? <small> ({host.name} startet die Runde)</small> : null}
          </p>
        )}
      </section>
      <div class="col-side">
        <Board store={store} />
        <Feed store={store} limit={20} />
      </div>
    </main>
  );
}
