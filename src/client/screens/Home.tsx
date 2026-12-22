import { useEffect, useState } from "preact/hooks";
import type { RoomListing } from "../../shared/api";
import { AVATAR_COLOR_IDS } from "../../shared/data/avatars";
import { nameKey, validateName } from "../../shared/names";
import { formatRoomCode, parseRoomCode, ROOM_CODE_LENGTH } from "../../shared/roomcode";
import { AvatarPicker } from "../components/AvatarPicker";
import { Ball } from "../components/Ball";
import { Dialog } from "../components/Dialog";
import { cleanName, NameField, nameError } from "../components/NameField";
import { Hero } from "../components/Sign";
import { ApiFailure, api } from "../net/http";
import { linkHandler, navigate, roomPath } from "../router";
import {
  leaderboard,
  loadConfig,
  loadLeaderboard,
  loadRooms,
  openRooms,
  roomTtlHours,
  useVisiblePoll,
} from "../state/hall";
import { loadIdentity, loadLastIdentity, saveIdentity, saveProfile } from "../storage";
import { roomNotice } from "./notices";

/** Accepts "k7mq 4xzp", "K7MQ-4XZP" or a pasted link ".../r/K7MQ4XZP". */
export function extractCode(input: string): { code: string | null; error: string | null } {
  const raw = input.trim();
  if (!raw) return { code: null, error: "Bitte gib den Raumcode ein." };
  const fromLink = /\/r\/([^/?#\s]+)/.exec(raw)?.[1];
  const candidate = fromLink ?? raw;
  const code = parseRoomCode(candidate);
  if (code) return { code, error: null };
  const cleaned = candidate.toUpperCase().replace(/[\s-]/g, "");
  if (/[01OIL]/.test(cleaned)) return { code: null, error: "Codes enthalten kein 0, O, 1, I oder L – vertippt?" };
  if (cleaned.length !== ROOM_CODE_LENGTH)
    return {
      code: null,
      error: `Der Code hat ${ROOM_CODE_LENGTH} Zeichen, z. B. K7MQ-4XZP (du hast ${cleaned.length}).`,
    };
  return { code: null, error: "Nur Buchstaben und Ziffern, z. B. K7MQ-4XZP." };
}

export function CodeForm({ autoFocus = false }: { autoFocus?: boolean }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      class="code-form"
      onSubmit={(e) => {
        e.preventDefault();
        const { code, error: err } = extractCode(value);
        setError(err);
        if (code) navigate(roomPath(code));
      }}
    >
      <label class="lbl" for="code-input">
        Raumcode oder Link
      </label>
      <input
        id="code-input"
        class="inp code-inp"
        value={value}
        placeholder="K7MQ-4XZP"
        autoComplete="off"
        autoCapitalize="characters"
        spellcheck={false}
        autoFocus={autoFocus}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={error ? "code-err" : undefined}
        data-testid="code-input"
        onInput={(e) => {
          setValue(e.currentTarget.value);
          if (error) setError(null);
        }}
      />
      {error && (
        <p class="err" id="code-err" role="alert">
          {error}
        </p>
      )}
      <button class="btn wide" type="submit" data-testid="join-code">
        Los geht's ›
      </button>
    </form>
  );
}

export function Footer({ admin = false }: { admin?: boolean }) {
  return (
    <footer class="foot">
      Kein Login, keine Cookies. Räume und Spielstände werden {roomTtlHours()} h nach der letzten Aktivität gelöscht.
      Die Rangliste merkt sich nur Namen und Punkte.
      {admin && (
        <>
          {" "}
          <a class="foot-admin" href="/admin" onClick={linkHandler("/admin")} data-testid="admin-link">
            Admin
          </a>
        </>
      )}
    </footer>
  );
}

const ROOMS_SHOWN = 5;

/** Who am I when joining with one click? Small line above the room list, with a dialog to change it. */
function JoinAs() {
  const [last, setLast] = useState(loadLastIdentity);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(AVATAR_COLOR_IDS[0]!);
  const [emoji, setEmoji] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const edit = () => {
    setName(last?.name ?? "");
    setColor(last?.color ?? AVATAR_COLOR_IDS[Math.floor(Math.random() * AVATAR_COLOR_IDS.length)]!);
    setEmoji(last?.emoji ?? null);
    setErr(null);
    setOpen(true);
  };
  return (
    <>
      <p class="join-as" data-testid="join-as">
        {last ? (
          <>
            <Ball name={last.name} color={last.color} emoji={last.emoji} size="sm" />
            <span>
              Ein Klick, und du bist drin als <b>{last.name}</b>.
            </span>
          </>
        ) : (
          <span>Beim ersten Beitreten fragen wir kurz nach deinem Namen.</span>
        )}
        <button type="button" class="btn ghost xs" onClick={edit}>
          {last ? "Ändern" : "Name festlegen"}
        </button>
      </p>
      <Dialog open={open} onClose={() => setOpen(false)} title="Dein Spielername" testid="dialog-join-as" wide>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const nErr = nameError(name);
            setErr(nErr);
            if (nErr) return;
            saveProfile({ name: cleanName(name), color, emoji });
            setLast(loadLastIdentity());
            setOpen(false);
          }}
        >
          <NameField value={name} onInput={setName} onDice={setEmoji} error={err} />
          <AvatarPicker color={color} emoji={emoji} onColor={setColor} onEmoji={setEmoji} />
          <div class="dlg-actions">
            <button type="button" class="btn ghost sm" onClick={() => setOpen(false)}>
              Abbrechen
            </button>
            <button type="submit" class="btn">
              Speichern
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

function RoomRow({
  room,
  busy,
  error,
  onJoin,
}: {
  room: RoomListing;
  busy: boolean;
  error: string | null;
  onJoin: () => void;
}) {
  const mine = loadIdentity(room.code) !== null;
  const full = room.playerCount >= room.maxPlayers;
  const title = room.title ?? `Raum ${formatRoomCode(room.code)}`;
  const label = mine ? "Weiter" : full ? "voll" : busy ? "Trete bei …" : "Beitreten";
  return (
    <li class={`room-row${mine ? " mine" : ""}`} data-testid={`room-row-${room.code}`}>
      <div class="rr-main">
        <span class={`rr-title${room.title ? "" : " mono"}`}>{title}</span>
        <span class="rr-meta">
          {room.phase === "playing" ? (
            <span class="ph live-ph">Runde {room.round} läuft</span>
          ) : (
            <span class="ph lobby-ph">Lobby</span>
          )}
          <span class="rr-host">
            <span aria-hidden="true">👑 </span>
            <span class="sr">Host: </span>
            {room.hostName}
          </span>
          <span class={full ? "rr-full" : undefined}>
            <span aria-hidden="true">👥 </span>
            {room.playerCount}/{room.maxPlayers}
            <span class="sr"> Personen</span>
          </span>
          <span>
            {room.cardSize}×{room.cardSize}
          </span>
          {mine && <span class="rr-mine">du bist drin</span>}
        </span>
        {error && (
          <span class="err" role="alert">
            {error}
          </span>
        )}
      </div>
      <button
        type="button"
        class={`btn sm${mine ? " cyan" : full ? " ghost" : ""}`}
        disabled={busy || (full && !mine)}
        data-testid="room-join"
        onClick={onJoin}
      >
        {label}
        {!full && !busy && <span aria-hidden="true">›</span>}
        <span class="sr"> – {title}</span>
      </button>
    </li>
  );
}

function OpenRooms() {
  const s = openRooms.value;
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const setError = (code: string, msg: string | null) =>
    setErrors((prev) => {
      const next = { ...prev };
      if (msg) next[code] = msg;
      else delete next[code];
      return next;
    });

  const join = async (room: RoomListing) => {
    const code = room.code;
    if (loadIdentity(code)) {
      navigate(roomPath(code));
      return;
    }
    const last = loadLastIdentity();
    const check = last ? validateName(last.name) : null;
    if (!last || !check?.ok) {
      navigate(roomPath(code)); // join form asks for a name
      return;
    }
    setBusy(code);
    setError(code, null);
    try {
      const res = await api.join(code, {
        name: check.name,
        ...(last.color ? { color: last.color } : {}),
        emoji: last.emoji ?? null,
      });
      saveIdentity(code, { playerId: res.playerId, token: res.token, name: res.name });
      if (res.nameAdjusted)
        roomNotice.value = { text: `Name war vergeben – du bist jetzt „${res.name}“.`, rename: true };
      navigate(roomPath(code));
    } catch (x) {
      setBusy(null);
      if (x instanceof ApiFailure) {
        if (x.code === "name_invalid" || x.code === "name_taken") {
          navigate(roomPath(code));
          return;
        }
        if (x.status === 404 || x.code === "room_full") {
          setError(code, x.status === 404 ? "Diesen Raum gibt es nicht mehr." : "Der Raum ist gerade voll geworden.");
          void loadRooms();
          return;
        }
      }
      setError(code, x instanceof Error ? x.message : "Das hat nicht geklappt.");
    }
  };

  const rooms = s.data;
  if (!rooms) {
    return s.kind === "error" ? (
      <div class="rooms-state" role="alert">
        <p class="err">Die Raumliste ist gerade nicht erreichbar.</p>
        <button type="button" class="btn ghost sm" onClick={() => void loadRooms()}>
          Nochmal versuchen
        </button>
      </div>
    ) : (
      <p class="rooms-state muted" aria-busy="true">
        Lade offene Räume <span class="dots" aria-hidden="true" />
      </p>
    );
  }
  if (rooms.length === 0) {
    return (
      <div class="rooms-state rooms-empty" data-testid="rooms-empty">
        <span class="rooms-empty-ball" aria-hidden="true">
          🎱
        </span>
        <p>
          Gerade läuft kein Meeting-Bingo.{" "}
          <a href="/neu" onClick={linkHandler("/neu")}>
            Mach doch eins auf!
          </a>
        </p>
      </div>
    );
  }
  const shown = showAll ? rooms : rooms.slice(0, ROOMS_SHOWN);
  return (
    <>
      <ul class="rooms" data-testid="room-list" aria-label={`${rooms.length} offene Räume`}>
        {shown.map((r) => (
          <RoomRow
            key={r.code}
            room={r}
            busy={busy === r.code}
            error={errors[r.code] ?? null}
            onJoin={() => void join(r)}
          />
        ))}
      </ul>
      {rooms.length > ROOMS_SHOWN && (
        <button type="button" class="btn ghost sm wide more-rooms" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Weniger zeigen" : `Alle ${rooms.length} Räume zeigen`}
        </button>
      )}
      {s.kind === "error" && <p class="note">Aktualisieren klappt gerade nicht – die Liste ist evtl. veraltet.</p>}
    </>
  );
}

export function TopFive() {
  const s = leaderboard.value;
  const entries = s.data?.entries.slice(0, 5);
  const last = loadLastIdentity();
  const myKey = last ? nameKey(last.name) : null;
  return (
    <section class="board lb-mini" aria-labelledby="h-top5" data-testid="top5">
      <div class="board-h">
        <h2 id="h-top5">
          <span aria-hidden="true">🏆 </span>Top 5
        </h2>
        <span class="r">dauerhaft · alle Räume</span>
      </div>
      {!entries ? (
        <p class="empty">{s.kind === "error" ? "Rangliste gerade nicht erreichbar." : "Lade Rangliste …"}</p>
      ) : entries.length === 0 ? (
        <p class="empty">Noch keine Punkte vergeben. Das erste BINGO holt sich die Krone!</p>
      ) : (
        <ol class="lb-top">
          {entries.map((e, i) => (
            <li key={e.key} class={e.key === myKey ? "me" : undefined}>
              <span class={`rk rk${i + 1}`}>{i + 1}</span>
              <span class="nm">
                {e.name}
                {e.key === myKey && <span class="you"> (du)</span>}
              </span>
              <span class="pts">
                {e.points}
                <small> Pkt</small>
              </span>
            </li>
          ))}
        </ol>
      )}
      <div class="lb-mini-foot">
        <a
          class="btn ghost sm wide"
          href="/rangliste"
          onClick={linkHandler("/rangliste")}
          data-testid="leaderboard-link"
        >
          Ganze Rangliste ›
        </a>
      </div>
    </section>
  );
}

export function Home() {
  useVisiblePoll(loadRooms, 5000);
  useVisiblePoll(loadLeaderboard, 30000);
  useEffect(() => {
    void loadConfig(); // warms the create screen and the TTL in the footer
  }, []);
  const count = openRooms.value.data?.length;
  return (
    <main class="start">
      <Hero />
      <div class="grid2 hall">
        <section class="box" aria-labelledby="h-join">
          <h2 id="h-join">
            <span class="n">1</span>Raum beitreten
            {count !== undefined && count > 0 && (
              <span class="led-count" data-testid="room-count">
                {count} offen
              </span>
            )}
          </h2>
          <JoinAs />
          <OpenRooms />
          <p class="or">
            <span>oder mit Code</span>
          </p>
          <CodeForm />
        </section>
        <div class="col">
          <section class="box" aria-labelledby="h-create">
            <h2 id="h-create">
              <span class="n">2</span>Neuen Raum eröffnen
            </h2>
            <p class="note lead">
              Du bist Gastgeber*in: Begriffe auswählen, eigene ergänzen, Link in den Meeting-Chat – fertig.
            </p>
            <a class="btn pink wide" href="/neu" onClick={linkHandler("/neu")} data-testid="create-room">
              Raum erstellen ›
            </a>
            <ul class="how">
              <li>🎟️ Jede Person bekommt eine eigene Karte</li>
              <li>🔴 Floskel gefallen? Feld stempeln!</li>
              <li>🎉 Reihe, Spalte oder Diagonale = BINGO</li>
            </ul>
          </section>
          <TopFive />
        </div>
      </div>
      <Footer admin />
    </main>
  );
}
