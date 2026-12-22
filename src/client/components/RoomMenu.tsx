import { useEffect, useRef, useState } from "preact/hooks";
import type { CardSize } from "../../shared/model";
import { cellsNeeded } from "../lib/terms";
import { quiet, toggleQuiet } from "../prefs";
import { navigate } from "../router";
import { roomDialog } from "../state/dialogs";
import type { RoomStore } from "../state/room-store";
import { toast } from "../state/ui";
import { forgetIdentity, saveProfile } from "../storage";
import { AvatarPicker } from "./AvatarPicker";
import { Ball } from "./Ball";
import { Dialog } from "./Dialog";
import { cleanName, NameField, nameError } from "./NameField";
import { copyRoomLink } from "./ShareBox";

export function QuietToggle({ withLabel = false }: { withLabel?: boolean }) {
  const on = quiet.value;
  return (
    <button
      type="button"
      class={withLabel ? "btn ghost sm" : "iconbtn"}
      aria-pressed={on}
      title="Pssst-Modus: leise, ohne Effekte (Taste T)"
      data-testid="quiet-toggle"
      onClick={() => {
        const now = toggleQuiet();
        toast(now ? "🤫 Pssst-Modus an: gedeckte Farben, keine Effekte" : "📣 Pssst-Modus aus – volle Halle!");
      }}
    >
      <span aria-hidden="true">🤫</span>
      {withLabel ? <span> Pssst-Modus</span> : <span class="sr">Pssst-Modus</span>}
    </button>
  );
}

export function RoomMenu({ store }: { store: RoomStore }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const me = store.me.value;
  const isHost = store.isHost.value;
  const playing = store.room.value?.phase === "playing";

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        wrap.current?.querySelector<HTMLElement>(".menu-btn")?.focus();
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const items = [...(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
        const i = items.indexOf(document.activeElement as HTMLElement);
        const next = items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length];
        next?.focus();
        e.preventDefault();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const act = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div class="menu-wrap" ref={wrap}>
      <button
        type="button"
        class="menu-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="menu-button"
        onClick={() => setOpen(!open)}
      >
        {me ? <Ball name={me.name} color={me.color} emoji={me.emoji} size="sm" /> : <span aria-hidden="true">☰</span>}
        <span class="nm">{me?.name ?? "Menü"}</span>
        <span aria-hidden="true" class="caret">
          ▾
        </span>
        <span class="sr">Menü</span>
      </button>
      {open && (
        <div class="menu" role="menu" aria-label="Raum-Menü">
          <button type="button" role="menuitem" onClick={act(() => (roomDialog.value = "profile"))}>
            ✏️ Name &amp; Avatar ändern
          </button>
          <button type="button" role="menuitem" onClick={act(() => void copyRoomLink(store.code))}>
            📋 Einladungslink kopieren
          </button>
          <button type="button" role="menuitem" onClick={act(() => toggleQuiet())}>
            🤫 Pssst-Modus {quiet.value ? "aus" : "an"} <kbd>T</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="menu-leaderboard"
            onClick={act(() => navigate("/rangliste"))}
          >
            🏆 Rangliste
          </button>
          {isHost && (
            <>
              <div class="menu-sep" role="presentation">
                Host
              </div>
              {playing ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-new-round"
                  onClick={act(() => (roomDialog.value = "newRound"))}
                >
                  🔄 Neue Runde …
                </button>
              ) : (
                <button type="button" role="menuitem" onClick={act(() => void store.run({ t: "host:start" }))}>
                  ▶️ Runde starten
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                data-testid="menu-players"
                onClick={act(() => (roomDialog.value = "players"))}
              >
                👥 Spieler verwalten …
              </button>
              <button type="button" role="menuitem" class="danger" onClick={act(() => (roomDialog.value = "close"))}>
                🗑️ Raum schließen …
              </button>
            </>
          )}
          <div class="menu-sep" role="presentation" />
          <button type="button" role="menuitem" onClick={act(() => (roomDialog.value = "leave"))}>
            🚪 Raum verlassen …
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- dialogs ----------

const close = () => {
  roomDialog.value = null;
};

export function RoomDialogs({ store }: { store: RoomStore }) {
  const d = roomDialog.value;
  return (
    <>
      <NewRoundDialog store={store} open={d === "newRound"} />
      <PlayersDialog store={store} open={d === "players"} />
      <CloseRoomDialog store={store} open={d === "close"} />
      <LeaveDialog store={store} open={d === "leave"} />
      <ProfileDialog store={store} open={d === "profile"} />
    </>
  );
}

function NewRoundDialog({ store, open }: { store: RoomStore; open: boolean }) {
  const room = store.room.value;
  const [size, setSize] = useState<CardSize>(room?.settings.cardSize ?? 5);
  const [free, setFree] = useState(room?.settings.freeCenter ?? true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open && room) {
      setSize(store.round.value?.cardSize ?? room.settings.cardSize);
      setFree(store.round.value?.freeCenter ?? room.settings.freeCenter);
    }
  }, [open]);
  if (!room) return null;
  const pool = room.termCount;
  const need = cellsNeeded(size, free);
  const tooSmall = pool < need;
  const submit = async () => {
    setBusy(true);
    const settings =
      size !== room.settings.cardSize || free !== room.settings.freeCenter
        ? { cardSize: size, freeCenter: size % 2 === 1 && free }
        : undefined;
    const ok = await store.run(settings ? { t: "host:newRound", settings } : { t: "host:newRound" });
    setBusy(false);
    if (ok) close();
  };
  return (
    <Dialog open={open} onClose={close} title="Neue Runde starten?" testid="dialog-new-round">
      <p>Alle Karten werden neu gemischt. Die laufende Runde endet, Platzierungen beginnen wieder bei&nbsp;1.</p>
      <fieldset class="seg">
        <legend class="lbl">Kartengröße</legend>
        {([5, 4, 3] as const).map((s) => (
          <label key={s} class="seg-opt">
            <input type="radio" name="nr-size" checked={size === s} onChange={() => setSize(s)} />
            <span>
              {s}×{s}
            </span>
          </label>
        ))}
      </fieldset>
      {size % 2 === 1 && (
        <label class="check">
          <input type="checkbox" checked={free} onChange={(e) => setFree(e.currentTarget.checked)} /> Freifeld in der
          Mitte
        </label>
      )}
      {tooSmall && (
        <p class="err" role="alert">
          Nur {pool} Begriffe im Topf – für {size}×{size} braucht es {need}.
        </p>
      )}
      <div class="dlg-actions">
        <button type="button" class="btn ghost sm" onClick={close}>
          Abbrechen
        </button>
        <button
          type="button"
          class="btn pink"
          disabled={busy || tooSmall}
          data-testid="confirm-new-round"
          onClick={submit}
        >
          🔄 Neue Runde
        </button>
      </div>
    </Dialog>
  );
}

function PlayersDialog({ store, open }: { store: RoomStore; open: boolean }) {
  const [confirm, setConfirm] = useState<{ id: string; kind: "kick" | "host" } | null>(null);
  useEffect(() => setConfirm(null), [open]);
  const others = store.players.value.filter((p) => p.id !== store.myId.value);
  const run = async (kind: "kick" | "host", id: string, name: string) => {
    const ok =
      kind === "kick"
        ? await store.run({ t: "host:kick", playerId: id }, `${name} wurde entfernt.`)
        : await store.run({ t: "host:transfer", playerId: id }, `👑 ${name} ist jetzt Host.`);
    setConfirm(null);
    if (ok && kind === "host") close();
  };
  return (
    <Dialog open={open} onClose={close} title="Spieler verwalten" testid="dialog-players" wide>
      {others.length === 0 ? (
        <p>Noch niemand außer dir in der Halle. Teile den Link!</p>
      ) : (
        <ul class="manage">
          {others.map((p) => (
            <li key={p.id}>
              <Ball name={p.name} color={p.color} emoji={p.emoji} size="sm" online={p.online} />
              <span class="nm">{p.name}</span>
              {confirm?.id === p.id ? (
                <span class="acts">
                  <span class="q">{confirm.kind === "kick" ? "Wirklich entfernen?" : "Host übergeben?"}</span>
                  <button type="button" class="btn sm pink" onClick={() => void run(confirm.kind, p.id, p.name)}>
                    Ja
                  </button>
                  <button type="button" class="btn ghost sm" onClick={() => setConfirm(null)}>
                    Nein
                  </button>
                </span>
              ) : (
                <span class="acts">
                  <button type="button" class="btn ghost sm" onClick={() => setConfirm({ id: p.id, kind: "host" })}>
                    👑 <span class="hide-xs">Host übergeben</span>
                    <span class="sr">an {p.name}</span>
                  </button>
                  <button
                    type="button"
                    class="btn ghost sm danger"
                    onClick={() => setConfirm({ id: p.id, kind: "kick" })}
                  >
                    Entfernen<span class="sr"> {p.name}</span>
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <p class="note">Entfernte Personen fliegen sofort raus. Ihr Name wird wieder frei.</p>
    </Dialog>
  );
}

function CloseRoomDialog({ store, open }: { store: RoomStore; open: boolean }) {
  return (
    <Dialog open={open} onClose={close} title="Raum schließen?" testid="dialog-close-room">
      <p>Der Raum wird für alle sofort gelöscht – mit Karten, Feed und Platzierungen.</p>
      <div class="dlg-actions">
        <button type="button" class="btn ghost sm" onClick={close}>
          Abbrechen
        </button>
        <button
          type="button"
          class="btn pink"
          onClick={async () => {
            if (await store.run({ t: "host:close" })) close();
          }}
        >
          🗑️ Raum schließen
        </button>
      </div>
    </Dialog>
  );
}

function LeaveDialog({ store, open }: { store: RoomStore; open: boolean }) {
  return (
    <Dialog open={open} onClose={close} title="Raum verlassen?" testid="dialog-leave">
      <p>Dein Platz und dein Name werden frei. Du kannst später mit dem Link neu beitreten – dann mit neuer Karte.</p>
      {store.isHost.value && store.players.value.length > 1 && (
        <p class="note">Als Host: Die Host-Rolle geht automatisch an eine andere Person.</p>
      )}
      <div class="dlg-actions">
        <button type="button" class="btn ghost sm" onClick={close}>
          Bleiben
        </button>
        <button
          type="button"
          class="btn pink"
          onClick={() => {
            store.leave();
            forgetIdentity(store.code);
            close();
            navigate("/");
            toast("👋 Du hast die Halle verlassen.");
          }}
        >
          🚪 Verlassen
        </button>
      </div>
    </Dialog>
  );
}

function ProfileDialog({ store, open }: { store: RoomStore; open: boolean }) {
  const me = store.me.value;
  const [name, setName] = useState(me?.name ?? "");
  const [color, setColor] = useState(me?.color ?? "c06");
  const [emoji, setEmoji] = useState<string | null>(me?.emoji ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open && me) {
      setName(me.name);
      setColor(me.color);
      setEmoji(me.emoji);
      setError(null);
    }
  }, [open]);
  if (!me) return null;
  const submit = async (e: Event) => {
    e.preventDefault();
    const err = nameError(name);
    if (err) {
      setError(err);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const trimmed = cleanName(name);
      if (trimmed !== me.name) await store.request({ t: "rename", name: trimmed });
      if (color !== me.color || emoji !== me.emoji) await store.request({ t: "avatar", color, emoji });
      saveProfile({ name: trimmed, color, emoji });
      close();
    } catch (x) {
      setError(x instanceof Error ? x.message : "Das hat nicht geklappt.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={close} title="Name & Avatar" testid="dialog-profile" wide>
      <form onSubmit={submit}>
        <NameField value={name} onInput={setName} onDice={setEmoji} error={error} label="Name" />
        <AvatarPicker color={color} emoji={emoji} onColor={setColor} onEmoji={setEmoji} />
        <div class="dlg-actions">
          <button type="button" class="btn ghost sm" onClick={close}>
            Abbrechen
          </button>
          <button type="submit" class="btn" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}
