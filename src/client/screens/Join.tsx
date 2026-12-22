import { useEffect, useMemo, useState } from "preact/hooks";
import type { RoomInfoResponse, StoredIdentity } from "../../shared/api";
import { AVATAR_COLOR_IDS } from "../../shared/data/avatars";
import { generateName } from "../../shared/namegen";
import { formatRoomCode } from "../../shared/roomcode";
import { AvatarPicker } from "../components/AvatarPicker";
import { cleanName, NameField, nameError } from "../components/NameField";
import { Hero } from "../components/Sign";
import { plural } from "../lib/format";
import { ApiFailure, api } from "../net/http";
import { linkHandler } from "../router";
import { roomTtlHours } from "../state/hall";
import { loadProfile, saveIdentity, saveProfile } from "../storage";
import { CodeForm, Footer } from "./Home";
import { roomNotice } from "./notices";

type InfoState =
  | { kind: "loading" }
  | { kind: "ok"; info: RoomInfoResponse }
  | { kind: "missing" }
  | { kind: "error"; message: string };

function initialIdentity() {
  const g = generateName();
  const p = loadProfile();
  return {
    // PLAN §4.1: name form prefilled with a 🎲 suggestion; a remembered name wins if there is one
    name: p?.name ?? g.name,
    emoji: p ? p.emoji : (g.emoji as string | null),
    color: p?.color ?? AVATAR_COLOR_IDS[Math.floor(Math.random() * AVATAR_COLOR_IDS.length)]!,
  };
}

export function RoomMissing({ code }: { code: string }) {
  return (
    <main class="start">
      <Hero compact />
      <section class="box center" data-testid="room-not-found">
        <h2>Raum nicht gefunden 🤷</h2>
        <p>
          Den Raum <b class="mono">{formatRoomCode(code)}</b> gibt es nicht (mehr). Räume verschwinden {roomTtlHours()}{" "}
          Stunden nach der letzten Aktivität oder wenn der Host sie schließt.
        </p>
        <div class="narrow">
          <CodeForm />
        </div>
        <p>
          <a class="btn pink" href="/neu" onClick={linkHandler("/neu")}>
            Neuen Raum eröffnen ›
          </a>
        </p>
      </section>
      <Footer />
    </main>
  );
}

export function JoinScreen({
  code,
  onJoined,
  notice,
}: {
  code: string;
  onJoined: (id: StoredIdentity) => void;
  notice?: string | null;
}) {
  const init = useMemo(initialIdentity, []);
  const [state, setState] = useState<InfoState>({ kind: "loading" });
  const [name, setName] = useState(init.name);
  const [color, setColor] = useState(init.color);
  const [emoji, setEmoji] = useState<string | null>(init.emoji);
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api.roomInfo(code).then(
      (info) => alive && setState({ kind: "ok", info }),
      (e: unknown) => {
        if (!alive) return;
        if (e instanceof ApiFailure && e.status === 404) setState({ kind: "missing" });
        else setState({ kind: "error", message: e instanceof Error ? e.message : "Fehler beim Laden." });
      },
    );
    return () => {
      alive = false;
    };
  }, [code]);

  if (state.kind === "missing") return <RoomMissing code={code} />;

  const submit = async (e: Event) => {
    e.preventDefault();
    const nErr = nameError(name);
    setNameErr(nErr);
    if (nErr) return;
    setBusy(true);
    setError(null);
    try {
      const clean = cleanName(name);
      const res = await api.join(code, { name: clean, color, emoji });
      const id = saveIdentity(code, { playerId: res.playerId, token: res.token, name: res.name });
      saveProfile({ name: res.nameAdjusted ? clean : res.name, color, emoji });
      if (res.nameAdjusted)
        roomNotice.value = { text: `Name war vergeben – du bist jetzt „${res.name}“.`, rename: true };
      onJoined(id);
    } catch (x) {
      setBusy(false);
      if (x instanceof ApiFailure && x.status === 404) setState({ kind: "missing" });
      else if (x instanceof ApiFailure && (x.code === "name_invalid" || x.code === "name_taken")) setNameErr(x.message);
      else setError(x instanceof Error ? x.message : "Das hat nicht geklappt.");
    }
  };

  const info = state.kind === "ok" ? state.info : null;
  const full = info ? info.playerCount >= info.maxPlayers : false;
  return (
    <main class="start">
      <Hero compact />
      <section class="box join" aria-labelledby="h-join-room" data-testid="join-screen">
        <h2 id="h-join-room">
          <span class="n">🎟️</span>
          {info?.title ? info.title : "Ab in die Halle!"}
        </h2>
        <p class="preview">
          <span class="roomled">
            <small>RAUM</small>
            {formatRoomCode(code)}
          </span>
          {state.kind === "loading" && <span class="muted">Lade Raum …</span>}
          {info && (
            <span class="muted">
              {info.phase === "playing" ? "Runde läuft" : "Wartet auf den Start"} ·{" "}
              {plural(info.playerCount, "Person", "Leute")} in der Halle · {info.cardSize}×{info.cardSize}
            </span>
          )}
        </p>
        {notice && (
          <p class="notice" role="status">
            {notice}
          </p>
        )}
        {state.kind === "error" && (
          <p class="err" role="alert">
            {state.message}
          </p>
        )}
        <form onSubmit={submit} noValidate>
          <NameField value={name} onInput={setName} onDice={setEmoji} error={nameErr} autoFocus />
          <details class="more">
            <summary>Farbe &amp; Emoji</summary>
            <AvatarPicker color={color} emoji={emoji} onColor={setColor} onEmoji={setEmoji} />
          </details>
          {full && <p class="err">Der Raum ist voll ({info?.maxPlayers} Personen).</p>}
          {error && (
            <p class="err" role="alert">
              {error}
            </p>
          )}
          <button class="btn pink wide" type="submit" disabled={busy || full} data-testid="join-submit">
            {busy ? "Trete bei …" : "Mitspielen ›"}
          </button>
        </form>
      </section>
      <Footer />
    </main>
  );
}
