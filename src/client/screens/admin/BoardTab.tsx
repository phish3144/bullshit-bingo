// Admin: leaderboard maintenance (delete an entry, merge two entries, reset everything).
import { useEffect, useState } from "preact/hooks";
import type { LeaderboardEntry, LeaderboardResponse } from "../../../shared/api";
import { ConfirmDialog } from "../../components/Confirm";
import { ago } from "../../lib/format";
import { adminApi, api } from "../../net/http";
import { AdminSessionExpired, adminCall, adminError } from "../../state/admin";
import { loadLeaderboard } from "../../state/hall";
import { toast } from "../../state/ui";

const RESET_WORD = "ZURÜCKSETZEN";

export function BoardTab() {
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [del, setDel] = useState<LeaderboardEntry | null>(null);
  const [from, setFrom] = useState("");
  const [into, setInto] = useState("");
  const [mergeErr, setMergeErr] = useState<string | null>(null);
  const [merging, setMerging] = useState(false);
  const [resetting, setResetting] = useState(false);

  const load = async () => {
    try {
      setData(await api.leaderboard());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Rangliste nicht erreichbar.");
    }
  };
  useEffect(() => {
    void load();
  }, []);
  // The public leaderboard may be ~2 s stale per worker isolate: apply the change locally, re-read a bit later.
  const changed = (update: (entries: LeaderboardEntry[]) => LeaderboardEntry[]) => {
    setData((prev) => (prev ? { ...prev, entries: update(prev.entries) } : prev));
    setTimeout(() => {
      void load();
      void loadLeaderboard(); // keep the public view in this tab in sync
    }, 2500);
  };

  const entries = data?.entries ?? [];
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const fromE = byKey.get(from);
  const intoE = byKey.get(into);
  const now = Date.now();

  const startMerge = (e: Event) => {
    e.preventDefault();
    if (!fromE || !intoE) {
      setMergeErr("Bitte zwei Einträge auswählen.");
      return;
    }
    if (from === into) {
      setMergeErr("Ein Eintrag lässt sich nicht mit sich selbst zusammenführen.");
      return;
    }
    setMergeErr(null);
    setMerging(true);
  };

  return (
    <div class="adm-board">
      <section class="box" aria-labelledby="h-adm-board">
        <div class="adm-sec-h">
          <h2 id="h-adm-board">Rangliste</h2>
          <span class="adm-count">{data ? `${entries.length} Einträge` : "…"}</span>
          <button type="button" class="btn ghost xs" onClick={() => void load()}>
            ↻ Aktualisieren
          </button>
        </div>
        {error && (
          <p class="err" role="alert">
            {error}
          </p>
        )}
        {!data ? (
          !error && (
            <p class="muted" aria-busy="true">
              Lade Rangliste <span class="dots" aria-hidden="true" />
            </p>
          )
        ) : entries.length === 0 ? (
          <p class="muted">Die Rangliste ist leer.</p>
        ) : (
          <ol class="adm-entries" data-testid="admin-entries">
            {entries.map((e, i) => (
              <li key={e.key} class="adm-entry" data-testid="admin-entry" data-key={e.key}>
                <span class="rk">{i + 1}</span>
                <span class="nm">
                  <b>{e.name}</b>
                  <small>
                    {e.points} Pkt · 🥇{e.wins} 🥈{e.seconds} 🥉{e.thirds} · {e.bingos} Bingos · {ago(e.lastAt, now)}
                  </small>
                </span>
                <span class="acts">
                  <button
                    type="button"
                    class="btn ghost xs"
                    onClick={() => {
                      setFrom(e.key);
                      setMergeErr(null);
                      requestAnimationFrame(() => document.getElementById("merge-into")?.focus());
                    }}
                  >
                    Zusammenführen<span class="sr"> {e.name}</span>
                  </button>
                  <button type="button" class="btn ghost xs danger" onClick={() => setDel(e)}>
                    Löschen<span class="sr"> {e.name}</span>
                  </button>
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <div class="adm-board-side">
        <section class="box" aria-labelledby="h-merge">
          <h2 id="h-merge">Zusammenführen</h2>
          <p class="note lead">
            Für Tippfehler und Doppelgänger („Kevin“ und „Kevin M.“): Punkte, Plätze und Bingos werden addiert, der
            erste Eintrag verschwindet.
          </p>
          <form onSubmit={startMerge} noValidate>
            <div class="field">
              <label class="lbl" for="merge-from">
                Eintrag
              </label>
              <select
                id="merge-from"
                class="inp sel"
                value={from}
                data-testid="merge-from"
                onChange={(e) => setFrom(e.currentTarget.value)}
              >
                <option value="">– auswählen –</option>
                {entries.map((e) => (
                  <option key={e.key} value={e.key}>
                    {e.name} ({e.points} Pkt)
                  </option>
                ))}
              </select>
            </div>
            <div class="field">
              <label class="lbl" for="merge-into">
                aufgehen lassen in
              </label>
              <select
                id="merge-into"
                class="inp sel"
                value={into}
                data-testid="merge-into"
                onChange={(e) => setInto(e.currentTarget.value)}
              >
                <option value="">– auswählen –</option>
                {entries
                  .filter((e) => e.key !== from)
                  .map((e) => (
                    <option key={e.key} value={e.key}>
                      {e.name} ({e.points} Pkt)
                    </option>
                  ))}
              </select>
            </div>
            {mergeErr && (
              <p class="err" role="alert">
                {mergeErr}
              </p>
            )}
            <button type="submit" class="btn wide" disabled={entries.length < 2} data-testid="merge-start">
              Zusammenführen …
            </button>
          </form>
        </section>

        <section class="box adm-dangerzone" aria-labelledby="h-reset">
          <h2 id="h-reset">Alles zurücksetzen</h2>
          <p class="note lead">Löscht alle Einträge der Rangliste. Das lässt sich nicht rückgängig machen.</p>
          <button
            type="button"
            class="btn pink wide"
            disabled={entries.length === 0}
            data-testid="reset-start"
            onClick={() => setResetting(true)}
          >
            Rangliste zurücksetzen …
          </button>
        </section>
      </div>

      <ConfirmDialog
        open={del !== null}
        title="Eintrag löschen?"
        confirmLabel="Löschen"
        danger
        testid="dialog-delete-entry"
        onClose={() => setDel(null)}
        onConfirm={async () => {
          if (!del) return null;
          try {
            await adminCall((t) => adminApi.deleteEntry(t, del.key));
            toast(`„${del.name}“ ist aus der Rangliste raus.`, "success");
            changed((list) => list.filter((x) => x.key !== del.key));
            return null;
          } catch (e) {
            if (e instanceof AdminSessionExpired) return null;
            return adminError(e);
          }
        }}
      >
        <p>
          „{del?.name}“ mit {del?.points} Punkten und {del?.bingos} Bingos wird gelöscht. Spielt die Person wieder,
          beginnt sie bei null.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={merging}
        title="Einträge zusammenführen?"
        confirmLabel="Zusammenführen"
        testid="dialog-merge"
        onClose={() => setMerging(false)}
        onConfirm={async () => {
          if (!fromE || !intoE) return "Bitte zwei Einträge auswählen.";
          try {
            const { entry } = await adminCall((t) => adminApi.merge(t, { from: fromE.key, into: intoE.key }));
            toast(`„${fromE.name}“ ist jetzt Teil von „${entry.name}“ (${entry.points} Pkt).`, "success");
            setFrom("");
            setInto("");
            changed((list) =>
              list
                .filter((x) => x.key !== fromE.key)
                .map((x) => (x.key === entry.key ? entry : x))
                .sort((a, b) => b.points - a.points || b.wins - a.wins || b.bingos - a.bingos || a.lastAt - b.lastAt),
            );
            return null;
          } catch (e) {
            if (e instanceof AdminSessionExpired) return null;
            return adminError(e);
          }
        }}
      >
        <p>
          „{fromE?.name}“ ({fromE?.points} Pkt) geht in „{intoE?.name}“ ({intoE?.points} Pkt) auf. Danach hat „
          {intoE?.name}“ {(fromE?.points ?? 0) + (intoE?.points ?? 0)} Punkte.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={resetting}
        title="Ganze Rangliste löschen?"
        confirmLabel="Endgültig zurücksetzen"
        danger
        typeToConfirm={RESET_WORD}
        testid="dialog-reset"
        onClose={() => setResetting(false)}
        onConfirm={async () => {
          try {
            await adminCall((t) => adminApi.reset(t));
            toast("Die Rangliste ist leer. Alles auf Anfang!", "success");
            changed(() => []);
            return null;
          } catch (e) {
            if (e instanceof AdminSessionExpired) return null;
            return adminError(e);
          }
        }}
      >
        <p>Alle {entries.length} Einträge mit allen Punkten werden gelöscht.</p>
      </ConfirmDialog>
    </div>
  );
}
