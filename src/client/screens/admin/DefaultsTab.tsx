// Admin: defaults for new rooms (GlobalDefaults).
import { useEffect, useState } from "preact/hooks";
import type { GlobalDefaults } from "../../../shared/api";
import type { CardSize } from "../../../shared/model";
import { adminApi } from "../../net/http";
import { adminCall, adminError } from "../../state/admin";
import { loadConfig } from "../../state/hall";

type NumKey = "maxPlayers" | "roomTtlHours" | "minPlayersForLeaderboard";

const NUMS: { key: NumKey; label: string; min: number; max: number; unit: string; hint: string }[] = [
  {
    key: "maxPlayers",
    label: "Max. Spieler pro Raum",
    min: 2,
    max: 100,
    unit: "Personen",
    hint: "Wer danach kommt, sieht „Raum voll“.",
  },
  {
    key: "roomTtlHours",
    label: "Raum löschen nach",
    min: 1,
    max: 168,
    unit: "Stunden ohne Aktivität",
    hint: "Spätestens nach 7 Tagen ist jeder Raum weg.",
  },
  {
    key: "minPlayersForLeaderboard",
    label: "Rangliste zählt ab",
    min: 1,
    max: 10,
    unit: "Spielern in der Runde",
    hint: "Ein Bingo bringt nur Punkte, wenn so viele eine Karte hatten. 1 = auch allein.",
  },
];

export function DefaultsTab() {
  const [saved, setSaved] = useState<GlobalDefaults | null>(null);
  const [form, setForm] = useState<Record<NumKey, string>>({
    maxPlayers: "",
    roomTtlHours: "",
    minPlayersForLeaderboard: "",
  });
  const [size, setSize] = useState<CardSize>(5);
  const [free, setFree] = useState(true);
  const [errors, setErrors] = useState<Partial<Record<NumKey, string>>>({});
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const apply = (d: GlobalDefaults) => {
    setSaved(d);
    setSize(d.cardSize);
    setFree(d.freeCenter);
    setForm({
      maxPlayers: String(d.maxPlayers),
      roomTtlHours: String(d.roomTtlHours),
      minPlayersForLeaderboard: String(d.minPlayersForLeaderboard),
    });
  };
  const load = async () => {
    setLoadErr(null);
    try {
      apply(await adminCall((t) => adminApi.settings(t)));
    } catch (e) {
      const msg = adminError(e);
      if (msg) setLoadErr(msg);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const submit = async (e: Event) => {
    e.preventDefault();
    const errs: Partial<Record<NumKey, string>> = {};
    const values: Partial<Record<NumKey, number>> = {};
    for (const n of NUMS) {
      const raw = form[n.key].trim();
      const v = Number(raw);
      if (!raw || !Number.isInteger(v) || v < n.min || v > n.max)
        errs[n.key] = `Bitte eine ganze Zahl von ${n.min} bis ${n.max}.`;
      else values[n.key] = v;
    }
    setErrors(errs);
    setDone(false);
    if (Object.keys(errs).length > 0) {
      document.getElementById(`def-${Object.keys(errs)[0]}`)?.focus();
      return;
    }
    setBusy(true);
    setSaveErr(null);
    try {
      const next = await adminCall((t) =>
        adminApi.saveSettings(t, {
          cardSize: size,
          freeCenter: free,
          maxPlayers: values.maxPlayers!,
          roomTtlHours: values.roomTtlHours!,
          minPlayersForLeaderboard: values.minPlayersForLeaderboard!,
        }),
      );
      apply(next);
      setDone(true);
      void loadConfig();
    } catch (x) {
      const msg = adminError(x);
      if (msg) setSaveErr(msg);
    } finally {
      setBusy(false);
    }
  };

  const dirty =
    saved !== null &&
    (size !== saved.cardSize ||
      free !== saved.freeCenter ||
      form.maxPlayers !== String(saved.maxPlayers) ||
      form.roomTtlHours !== String(saved.roomTtlHours) ||
      form.minPlayersForLeaderboard !== String(saved.minPlayersForLeaderboard));

  return (
    <section class="box adm-defaults" aria-labelledby="h-defaults">
      <div class="adm-sec-h">
        <h2 id="h-defaults">Standardwerte</h2>
        <span class="adm-count">gilt für neue Räume</span>
      </div>
      <p class="note lead">
        Laufende Räume behalten ihre Einstellungen. Hosts können Kartengröße und Freifeld noch ändern.
      </p>
      {loadErr && (
        <div role="alert">
          <p class="err">{loadErr}</p>
          <button type="button" class="btn ghost sm" onClick={() => void load()}>
            Nochmal versuchen
          </button>
        </div>
      )}
      {!saved ? (
        !loadErr && (
          <p class="muted" aria-busy="true">
            Lade Einstellungen <span class="dots" aria-hidden="true" />
          </p>
        )
      ) : (
        <form onSubmit={submit} noValidate data-testid="admin-defaults">
          <fieldset class="seg">
            <legend class="lbl">Kartengröße (vorausgewählt)</legend>
            {([5, 4, 3] as const).map((s) => (
              <label key={s} class="seg-opt">
                <input
                  type="radio"
                  name="def-size"
                  checked={size === s}
                  data-testid={`def-size-${s}`}
                  onChange={() => {
                    setSize(s);
                    setDone(false);
                  }}
                />
                <span>
                  {s}×{s}
                </span>
              </label>
            ))}
          </fieldset>
          <label class="check">
            <input
              type="checkbox"
              checked={free}
              data-testid="def-free"
              onChange={(e) => {
                setFree(e.currentTarget.checked);
                setDone(false);
              }}
            />
            Freifeld in der Mitte (nur bei 3×3 und 5×5)
          </label>
          <div class="adm-nums">
            {NUMS.map((n) => (
              <div class="field" key={n.key}>
                <label class="lbl" for={`def-${n.key}`}>
                  {n.label}
                </label>
                <div class="num-row">
                  <input
                    id={`def-${n.key}`}
                    class="inp num"
                    type="number"
                    inputMode="numeric"
                    min={n.min}
                    max={n.max}
                    step={1}
                    value={form[n.key]}
                    aria-invalid={errors[n.key] ? "true" : undefined}
                    aria-describedby={`def-${n.key}-hint${errors[n.key] ? ` def-${n.key}-err` : ""}`}
                    data-testid={`def-${n.key}`}
                    onInput={(e) => {
                      setForm({ ...form, [n.key]: e.currentTarget.value });
                      setDone(false);
                    }}
                  />
                  <span class="unit">{n.unit}</span>
                </div>
                <p class="note" id={`def-${n.key}-hint`}>
                  {n.hint} ({n.min}–{n.max})
                </p>
                {errors[n.key] && (
                  <p class="err" id={`def-${n.key}-err`} role="alert">
                    {errors[n.key]}
                  </p>
                )}
              </div>
            ))}
          </div>
          {saveErr && (
            <p class="err" role="alert">
              {saveErr}
            </p>
          )}
          <div class="adm-save">
            <span class={`adm-saved${dirty ? " dirty" : ""}`} role="status" data-testid="defaults-status">
              {done && !dirty ? "✓ Gespeichert – gilt für neue Räume." : dirty ? "Ungespeicherte Änderungen" : ""}
            </span>
            <button
              type="button"
              class="btn ghost sm"
              disabled={!dirty || busy}
              onClick={() => {
                if (saved) apply(saved);
                setErrors({});
              }}
            >
              Verwerfen
            </button>
            <button type="submit" class="btn" disabled={busy} data-testid="defaults-save">
              {busy ? "Speichere …" : "Speichern"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
