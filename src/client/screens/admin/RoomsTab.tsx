// Admin: all open rooms, players per room, kick and close.
import { useState } from "preact/hooks";
import type { AdminPlayer, AdminRoomResponse, RoomListing } from "../../../shared/api";
import { formatRoomCode } from "../../../shared/roomcode";
import { ConfirmDialog } from "../../components/Confirm";
import { ago, clock } from "../../lib/format";
import { ApiFailure, adminApi, api } from "../../net/http";
import { AdminSessionExpired, adminCall, adminError } from "../../state/admin";
import { useVisiblePoll } from "../../state/hall";
import { toast } from "../../state/ui";

function roomTitle(r: RoomListing): string {
  return r.title ?? `Raum ${formatRoomCode(r.code)}`;
}

function Phase({ r }: { r: RoomListing }) {
  return r.phase === "playing" ? (
    <span class="ph live-ph">Runde {r.round} läuft</span>
  ) : (
    <span class="ph lobby-ph">Lobby</span>
  );
}

function RoomDetail({ code, onBack, onGone }: { code: string; onBack: () => void; onGone: () => void }) {
  const [data, setData] = useState<AdminRoomResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [kick, setKick] = useState<AdminPlayer | null>(null);
  const [closing, setClosing] = useState(false);

  const load = async () => {
    try {
      setData(await adminCall((t) => adminApi.room(t, code)));
      setError(null);
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 404) setMissing(true);
      else {
        const msg = adminError(e);
        if (msg) setError(msg);
      }
    }
  };
  useVisiblePoll(load, 5000, [code]);

  const room = data?.room;
  const title = room ? roomTitle(room) : `Raum ${formatRoomCode(code)}`;
  return (
    <section class="box adm-detail" aria-labelledby="h-room-detail" data-testid="admin-room-detail">
      <div class="adm-detail-h">
        <button type="button" class="btn ghost xs adm-back" onClick={onBack}>
          ‹ Alle Räume
        </button>
        <h2 id="h-room-detail">{title}</h2>
      </div>
      {missing ? (
        <div>
          <p>Diesen Raum gibt es nicht mehr – geschlossen oder abgelaufen.</p>
          <button type="button" class="btn ghost sm" onClick={onGone}>
            Zur Liste
          </button>
        </div>
      ) : !data ? (
        error ? (
          <p class="err" role="alert">
            {error}
          </p>
        ) : (
          <p class="muted" aria-busy="true">
            Lade Raum <span class="dots" aria-hidden="true" />
          </p>
        )
      ) : (
        <>
          <dl class="adm-facts">
            <div>
              <dt>Code</dt>
              <dd class="mono">{formatRoomCode(code)}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                <Phase r={data.room} />
              </dd>
            </div>
            <div>
              <dt>Spieler</dt>
              <dd>
                {data.room.playerCount}/{data.room.maxPlayers}
              </dd>
            </div>
            <div>
              <dt>Karte</dt>
              <dd>
                {data.room.cardSize}×{data.room.cardSize}
              </dd>
            </div>
            <div>
              <dt>Eröffnet</dt>
              <dd>{clock(data.room.createdAt)} Uhr</dd>
            </div>
            <div>
              <dt>Zuletzt aktiv</dt>
              <dd>{ago(data.room.updatedAt, Date.now())}</dd>
            </div>
          </dl>
          {error && (
            <p class="err" role="alert">
              {error}
            </p>
          )}
          <h3 class="adm-h3">Spieler ({data.players.length})</h3>
          {data.players.length === 0 ? (
            <p class="muted">Niemand mehr im Raum.</p>
          ) : (
            <ul class="manage adm-players" data-testid="admin-players">
              {data.players.map((p) => (
                <li key={p.id} data-testid="admin-player">
                  <i class={`dot ${p.online ? "on" : "off"}`} title={p.online ? "online" : "offline"} />
                  <span class="nm">
                    {p.name}
                    {p.isHost && <span class="adm-tag">Host</span>}
                  </span>
                  <span class="sr">{p.online ? "online" : "offline"}</span>
                  <span class="acts">
                    <button type="button" class="btn ghost sm danger" onClick={() => setKick(p)}>
                      Entfernen<span class="sr"> {p.name}</span>
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div class="adm-danger">
            <button type="button" class="btn pink sm" data-testid="admin-close-room" onClick={() => setClosing(true)}>
              🗑️ Raum schließen …
            </button>
          </div>
        </>
      )}
      <ConfirmDialog
        open={kick !== null}
        title="Spieler entfernen?"
        confirmLabel="Entfernen"
        danger
        testid="dialog-admin-kick"
        onClose={() => setKick(null)}
        onConfirm={async () => {
          if (!kick) return null;
          try {
            await adminCall((t) => adminApi.kick(t, code, { playerId: kick.id }));
            toast(`${kick.name} wurde entfernt.`, "success");
            void load();
            return null;
          } catch (e) {
            if (e instanceof AdminSessionExpired) return null;
            return adminError(e);
          }
        }}
      >
        <p>
          <b>{kick?.name}</b> fliegt sofort aus „{title}“ und landet auf der Startseite. Mit dem Link kann die Person
          neu beitreten.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={closing}
        title="Raum schließen?"
        confirmLabel="Raum schließen"
        danger
        testid="dialog-admin-close"
        onClose={() => setClosing(false)}
        onConfirm={async () => {
          try {
            await adminCall((t) => adminApi.closeRoom(t, code));
            toast(`„${title}“ ist geschlossen.`, "success");
            onGone();
            return null;
          } catch (e) {
            if (e instanceof AdminSessionExpired) return null;
            if (e instanceof ApiFailure && e.status === 404) {
              onGone();
              return null;
            }
            return adminError(e);
          }
        }}
      >
        <p>
          „{title}“ wird für alle {data?.players.length ?? ""} Spieler sofort gelöscht – mit Karten, Feed und
          Platzierungen. Bereits vergebene Ranglistenpunkte bleiben.
        </p>
      </ConfirmDialog>
    </section>
  );
}

export function RoomsTab() {
  const [rooms, setRooms] = useState<RoomListing[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // The public room list may be a few seconds stale per worker isolate: hide rooms closed here meanwhile.
  const [closedHere, setClosedHere] = useState<Map<string, number>>(new Map());
  const load = async () => {
    try {
      const now = Date.now();
      const list = (await api.rooms()).rooms;
      setRooms(list.filter((r) => (closedHere.get(r.code) ?? 0) < now));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Raumliste nicht erreichbar.");
    }
  };
  useVisiblePoll(load, 5000);
  const back = () => {
    const code = selected;
    setSelected(null);
    // return focus to the row we came from (mobile: the list was hidden)
    requestAnimationFrame(() => document.getElementById(`adm-room-${code}`)?.focus());
  };

  return (
    <div class={`adm-split${selected ? " has-detail" : ""}`}>
      <section class="box adm-list" aria-labelledby="h-adm-rooms">
        <div class="adm-sec-h">
          <h2 id="h-adm-rooms">Offene Räume</h2>
          <span class="adm-count">{rooms ? rooms.length : "…"}</span>
          <button type="button" class="btn ghost xs" onClick={() => void load()}>
            ↻ Aktualisieren
          </button>
        </div>
        {error && (
          <p class="err" role="alert">
            {error}
          </p>
        )}
        {!rooms ? (
          !error && (
            <p class="muted" aria-busy="true">
              Lade Räume <span class="dots" aria-hidden="true" />
            </p>
          )
        ) : rooms.length === 0 ? (
          <p class="muted">Gerade ist kein Raum offen.</p>
        ) : (
          <ul class="adm-rooms" data-testid="admin-room-list">
            {rooms.map((r) => (
              <li key={r.code}>
                <button
                  type="button"
                  id={`adm-room-${r.code}`}
                  class={`adm-room${selected === r.code ? " sel" : ""}`}
                  aria-current={selected === r.code ? "true" : undefined}
                  data-testid={`admin-room-${r.code}`}
                  onClick={() => setSelected(r.code)}
                >
                  <span class={`rr-title${r.title ? "" : " mono"}`}>{roomTitle(r)}</span>
                  <span class="rr-meta">
                    <Phase r={r} />
                    <span>
                      <span aria-hidden="true">👑 </span>
                      <span class="sr">Host: </span>
                      {r.hostName}
                    </span>
                    <span>
                      <span aria-hidden="true">👥 </span>
                      {r.playerCount}/{r.maxPlayers}
                      <span class="sr"> Personen</span>
                    </span>
                    <span>{ago(r.updatedAt, Date.now())}</span>
                  </span>
                  <span class="chev" aria-hidden="true">
                    ›
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {selected ? (
        <RoomDetail
          key={selected}
          code={selected}
          onBack={back}
          onGone={() => {
            const code = selected;
            setSelected(null);
            setClosedHere((prev) => new Map(prev).set(code, Date.now() + 20_000));
            setRooms((prev) => prev?.filter((r) => r.code !== code) ?? null);
          }}
        />
      ) : (
        <section class="box adm-detail adm-placeholder" aria-hidden="true">
          <p class="muted">
            Wähle links einen Raum, um Spieler zu sehen, jemanden zu entfernen oder den Raum zu schließen.
          </p>
        </section>
      )}
    </div>
  );
}
