import { useState } from "preact/hooks";
import { BingoCard } from "../components/Card";
import { Feed } from "../components/Feed";
import { Board, Strip } from "../components/Players";
import { QuietToggle } from "../components/RoomMenu";
import { copyRoomLink } from "../components/ShareBox";
import { formatElapsed, medal } from "../lib/format";
import { roomDialog } from "../state/dialogs";
import type { RoomStore } from "../state/room-store";

function MyStatus({ store }: { store: RoomStore }) {
  const card = store.card.value;
  const own = store.ownProgress.value;
  if (!card || !own) return null;
  if (card.place) {
    return (
      <div class="mystatus won" data-testid="my-status">
        <div class="big" data-testid="my-place">
          BINGO! Du bist <b>{card.place}.</b>! <span aria-hidden="true">{medal(card.place)}</span>
        </div>
        <div class="note">Gewinnlinie gesperrt · du kannst weiterstempeln</div>
      </div>
    );
  }
  return (
    <div class="mystatus" data-testid="my-status">
      <div class="big">
        {own.toBingo === 1 ? (
          <>
            Noch <b>1</b> – gleich knallt's! <span aria-hidden="true">🔥</span>
          </>
        ) : (
          <>
            Noch <b>{own.toBingo}</b> bis Bingo
          </>
        )}
      </div>
      <div class="note">
        {own.marked} von {own.cells} markiert
      </div>
    </div>
  );
}

function RoundResult({ store }: { store: RoomStore }) {
  const res = store.lastRoundResult.value;
  const round = store.round.value;
  const [hidden, setHidden] = useState<number | null>(null);
  if (!res || !round || res.roundNo !== round.no - 1 || hidden === res.roundNo) return null;
  const myId = store.myId.value;
  return (
    <section class="board result" aria-labelledby="res-h" data-testid="round-result">
      <div class="board-h">
        <h2 id="res-h">Runde {res.roundNo}</h2>
        <button type="button" class="x" aria-label="Ergebnis ausblenden" onClick={() => setHidden(res.roundNo)}>
          ✕
        </button>
      </div>
      {res.winners.length === 0 ? (
        <p class="empty">Kein BINGO in dieser Runde – zu wenig Bullshit?</p>
      ) : (
        <ol class="podium-list">
          {res.winners.slice(0, 5).map((w) => (
            <li key={w.playerId} class={w.playerId === myId ? "me" : ""}>
              <span class="medal">{w.place <= 3 ? medal(w.place) : `${w.place}.`}</span>
              <span class="nm">{w.playerId === myId ? "Du" : w.name}</span>
              <span class="t">{formatElapsed(w.elapsedMs)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function Game({ store }: { store: RoomStore }) {
  const card = store.card.value;
  const isHost = store.isHost.value;
  const a = store.announcement.value;
  const shakeKey = a?.isMe && a.loud ? a.key : 0;
  return (
    <main class="game" data-testid="game">
      <div class="col-card">
        <Strip store={store} />
        {card ? (
          <BingoCard store={store} shakeKey={shakeKey} />
        ) : (
          <div class="box center">
            Du hast in dieser Runde noch keine Karte. Beim nächsten Rundenstart bist du dabei!
          </div>
        )}
        <MyStatus store={store} />
        <div class="tools">
          {isHost && (
            <button
              type="button"
              class="btn pink sm"
              data-testid="new-round"
              onClick={() => (roomDialog.value = "newRound")}
            >
              🔄 Neue Runde
            </button>
          )}
          <button type="button" class="btn cyan sm" onClick={() => void copyRoomLink(store.code)}>
            📋 Link kopieren
          </button>
          <QuietToggle withLabel />
        </div>
      </div>
      <div class="col-side">
        <RoundResult store={store} />
        <Board store={store} />
        <Feed store={store} />
      </div>
    </main>
  );
}
