import { useEffect, useMemo, useState } from "preact/hooks";
import type { StoredIdentity } from "../../shared/api";
import { formatRoomCode } from "../../shared/roomcode";
import { BingoOverlay } from "../components/BingoOverlay";
import { ConnectionBanner } from "../components/ConnectionBanner";
import { Ticker } from "../components/Feed";
import { QuietToggle, RoomDialogs, RoomMenu } from "../components/RoomMenu";
import { copyRoomLink } from "../components/ShareBox";
import { Hero, Sign } from "../components/Sign";
import { linkHandler } from "../router";
import { roomDialog } from "../state/dialogs";
import { RoomStore } from "../state/room-store";
import { forgetIdentity, loadIdentity } from "../storage";
import { EndScreen } from "./End";
import { Game } from "./Game";
import { JoinScreen } from "./Join";
import { Lobby } from "./Lobby";
import { roomNotice } from "./notices";

export function RoomRoute({ code }: { code: string }) {
  const [identity, setIdentity] = useState<StoredIdentity | null>(() => loadIdentity(code));
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => setIdentity(loadIdentity(code)), [code]);
  if (!identity) return <JoinScreen code={code} onJoined={setIdentity} notice={notice} />;
  return (
    <RoomSession
      key={identity.token}
      code={code}
      identity={identity}
      onTokenInvalid={() => {
        forgetIdentity(code);
        setNotice("Deine Sitzung ist abgelaufen oder ungültig – bitte tritt neu bei.");
        setIdentity(null);
      }}
    />
  );
}

function RoomHeader({ store }: { store: RoomStore }) {
  const round = store.round.value;
  return (
    <header class="top">
      <div class="top-in">
        <a href="/" class="brand" onClick={linkHandler("/")} title="Zur Startseite">
          <Sign size="bar" />
        </a>
        <button
          type="button"
          class="roomled"
          title="Einladungslink kopieren"
          data-testid="header-room-code"
          onClick={() => void copyRoomLink(store.code)}
        >
          <small>RAUM</small>
          <span>{formatRoomCode(store.code)}</span>
          <span class="sr"> – Einladungslink kopieren</span>
        </button>
        {round && (
          <span class="round-badge" data-testid="round-badge">
            Runde {round.no}
          </span>
        )}
        <span class="spacer" />
        <QuietToggle />
        <RoomMenu store={store} />
      </div>
      <Ticker store={store} />
    </header>
  );
}

function Notice() {
  const n = roomNotice.value;
  if (!n) return null;
  return (
    <div class="room-notice" role="status" data-testid="room-notice">
      <span>{n.text}</span>
      {n.rename && (
        <button
          type="button"
          class="btn ghost xs"
          onClick={() => {
            roomNotice.value = null;
            roomDialog.value = "profile";
          }}
        >
          ändern
        </button>
      )}
      <button type="button" class="x" aria-label="Hinweis schließen" onClick={() => (roomNotice.value = null)}>
        ✕
      </button>
    </div>
  );
}

function Replaced({ store }: { store: RoomStore }) {
  return (
    <div class="replaced" role="alertdialog" aria-labelledby="replaced-h" data-testid="replaced-notice">
      <div class="box center">
        <h2 id="replaced-h">In einem anderen Tab geöffnet</h2>
        <p>Du spielst diesen Raum schon in mehreren Tabs oder Geräten. Dieser Tab wurde deshalb getrennt.</p>
        <button type="button" class="btn pink" onClick={() => store.resume()}>
          Hier weiterspielen
        </button>
      </div>
    </div>
  );
}

function Connecting({ store }: { store: RoomStore }) {
  const s = store.status.value;
  return (
    <main class="start">
      <Hero compact />
      <section class="box center" aria-busy="true" data-testid="connecting">
        <h2>
          Betrete die Halle <span class="dots" aria-hidden="true" />
        </h2>
        <p class="muted mono">{formatRoomCode(store.code)}</p>
        {s === "reconnecting" && <p class="note">Verbindung klappt noch nicht – ich versuche es weiter …</p>}
        {s === "offline" && <p class="err">Du bist offline. Sobald das Netz wieder da ist, geht's los.</p>}
      </section>
    </main>
  );
}

function RoomSession({
  code,
  identity,
  onTokenInvalid,
}: {
  code: string;
  identity: StoredIdentity;
  onTokenInvalid: () => void;
}) {
  const store = useMemo(() => new RoomStore(code, identity), [code, identity.token]);
  useEffect(() => {
    store.start();
    if (import.meta.env.DEV) (window as unknown as { __bsbStore?: RoomStore }).__bsbStore = store;
    return () => {
      store.stop();
      roomDialog.value = null;
      roomNotice.value = null;
    };
  }, [store]);

  const title = store.room.value?.title;
  useEffect(() => {
    document.title = `${title ?? `Raum ${formatRoomCode(code)}`} · Bullshit-Bingo`;
  }, [title, code]);

  const terminal = store.terminal.value;
  useEffect(() => {
    if (terminal === "token") onTokenInvalid();
    if (terminal === "kicked" || terminal === "gone") forgetIdentity(code);
  }, [terminal]);

  if (terminal === "kicked" || terminal === "gone" || terminal === "version")
    return <EndScreen reason={terminal} code={code} />;
  if (terminal === "token") return null;
  if (!store.welcomed.value) return <Connecting store={store} />;
  const phase = store.room.value?.phase;
  return (
    <div class="room">
      <RoomHeader store={store} />
      <ConnectionBanner store={store} />
      <Notice />
      {phase === "playing" ? <Game store={store} /> : <Lobby store={store} />}
      <BingoOverlay store={store} />
      <RoomDialogs store={store} />
      {terminal === "replaced" && <Replaced store={store} />}
    </div>
  );
}
