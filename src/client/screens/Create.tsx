import { useEffect, useMemo, useState } from "preact/hooks";
import type { ConfigResponse, CreateRoomRequest } from "../../shared/api";
import { AVATAR_COLOR_IDS } from "../../shared/data/avatars";
import type { CardSize } from "../../shared/model";
import { generateName } from "../../shared/namegen";
import { AvatarPicker } from "../components/AvatarPicker";
import { cleanName, NameField, nameError } from "../components/NameField";
import { Hero } from "../components/Sign";
import {
  cellsNeeded,
  MAX_CUSTOM_TERMS,
  RECOMMENDED_POOL,
  TERM_MAX,
  TERM_MIN,
  termKey,
  validateTerm,
} from "../lib/terms";
import { ApiFailure, api } from "../net/http";
import { linkHandler, navigate, roomPath } from "../router";
import { config, loadConfig } from "../state/hall";
import { loadProfile, saveIdentity, saveProfile } from "../storage";

const TITLE_MAX = 60;

interface CustomIssue {
  text: string;
  reason: string;
  enableId?: string;
}

type ConfigTerm = ConfigResponse["terms"][number];

/** Parses the textarea (one term per line) into valid terms and human-readable issues. */
export function parseCustomTerms(
  text: string,
  disabled: Set<string>,
  defaultsByKey: Map<string, ConfigTerm>,
): { valid: string[]; issues: CustomIssue[] } {
  const valid: string[] = [];
  const issues: CustomIssue[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const check = validateTerm(line);
    if (!check.ok) {
      const reason =
        check.problem === "too_short"
          ? `zu kurz (mind. ${TERM_MIN} Zeichen)`
          : check.problem === "too_long"
            ? `zu lang (max. ${TERM_MAX} Zeichen)`
            : check.problem === "zalgo"
              ? "zu viele Akzente"
              : "braucht Buchstaben oder Ziffern";
      issues.push({ text: check.text || line.trim(), reason });
      continue;
    }
    const t = check.text;
    const key = check.key;
    const def = defaultsByKey.get(key);
    if (def) {
      issues.push(
        disabled.has(def.id)
          ? { text: t, reason: "steht schon in der Standardliste (abgewählt)", enableId: def.id }
          : { text: t, reason: "steht schon in der Standardliste" },
      );
      continue;
    }
    if (seen.has(key)) {
      issues.push({ text: t, reason: "doppelt" });
      continue;
    }
    if (valid.length >= MAX_CUSTOM_TERMS) {
      issues.push({ text: t, reason: `mehr als ${MAX_CUSTOM_TERMS} eigene Begriffe` });
      continue;
    }
    seen.add(key);
    valid.push(t);
  }
  return { valid, issues };
}

function initialIdentity() {
  const p = loadProfile();
  if (p) return p;
  const g = generateName();
  return {
    name: g.name,
    emoji: g.emoji as string | null,
    color: AVATAR_COLOR_IDS[Math.floor(Math.random() * AVATAR_COLOR_IDS.length)]!,
  };
}

export function Create() {
  const init = useMemo(initialIdentity, []);
  const cfgState = config.value;
  const cfg = cfgState.data;
  const [name, setName] = useState(init.name);
  const [color, setColor] = useState(init.color);
  const [emoji, setEmoji] = useState<string | null>(init.emoji);
  const [title, setTitle] = useState("");
  const [size, setSize] = useState<CardSize>(cfg?.defaults.cardSize ?? 5);
  const [free, setFree] = useState(cfg?.defaults.freeCenter ?? true);
  // Defaults from the admin settings preselect size/free centre until the host touches them.
  const [touched, setTouched] = useState(false);
  const [disabled, setDisabled] = useState<Set<string>>(new Set());
  const [customText, setCustomText] = useState("");
  // Categories start open on wide screens; on phones they are collapsed to keep the page short.
  const [openCats, setOpenCats] = useState<Set<string>>(() =>
    typeof matchMedia === "function" && matchMedia("(min-width: 641px)").matches ? new Set(["*"]) : new Set(),
  );

  // Always fetch a fresh config (admin changes apply to new rooms); a cached one shows meanwhile.
  useEffect(() => {
    void loadConfig();
  }, []);
  useEffect(() => {
    if (!cfg || touched) return;
    setSize(cfg.defaults.cardSize);
    setFree(cfg.defaults.freeCenter);
  }, [cfg]);

  const terms = cfg?.terms ?? [];
  const categories = useMemo(
    () => (cfg ? cfg.categories.filter((c) => cfg.terms.some((t) => t.category === c.id)) : []),
    [cfg],
  );
  const defaultsByKey = useMemo(() => new Map(terms.map((t) => [termKey(t.text), t])), [cfg]);
  const isOpen = (id: string) => openCats.has(id) || openCats.has("*");
  const toggleCat = (id: string) => {
    const next = new Set(openCats.has("*") ? categories.map((c) => c.id) : openCats);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpenCats(next);
  };
  const [busy, setBusy] = useState(false);
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const custom = useMemo(
    () => parseCustomTerms(customText, disabled, defaultsByKey),
    [customText, disabled, defaultsByKey],
  );
  const enabledDefaults = terms.filter((t) => !disabled.has(t.id)).length;
  const active = enabledDefaults + custom.valid.length;
  const effectiveFree = size % 2 === 1 && free;
  const need = cellsNeeded(size, effectiveFree);
  const recommended = RECOMMENDED_POOL[size];
  const tooFew = cfg !== null && active < need;

  const toggle = (id: string) => {
    const next = new Set(disabled);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setDisabled(next);
  };
  const setCategory = (cat: string, on: boolean) => {
    const next = new Set(disabled);
    for (const t of terms) if (t.category === cat) on ? next.delete(t.id) : next.add(t.id);
    setDisabled(next);
  };
  const chooseSize = (s: CardSize) => {
    setTouched(true);
    setSize(s);
    // the admin default for its own size, otherwise 5×5 with and 3×3 ("Schnell-Bingo") without free centre
    setFree(cfg && s === cfg.defaults.cardSize ? cfg.defaults.freeCenter : s === 5);
  };

  const submit = async (e: Event) => {
    e.preventDefault();
    const nErr = nameError(name);
    setNameErr(nErr);
    if (nErr || tooFew || !cfg) return;
    setBusy(true);
    setError(null);
    const req: CreateRoomRequest = {
      host: { name: cleanName(name), color, emoji },
      settings: { title: title.trim() || null, cardSize: size, freeCenter: effectiveFree },
      // only ids that are still in the current list (the admin may have changed it meanwhile)
      terms: { disabledDefaults: terms.filter((t) => disabled.has(t.id)).map((t) => t.id), custom: custom.valid },
    };
    try {
      const res = await api.createRoom(req);
      saveIdentity(res.code, { playerId: res.playerId, token: res.token, name: res.name });
      saveProfile({ name: res.name, color, emoji });
      navigate(roomPath(res.code));
    } catch (x) {
      setBusy(false);
      if (x instanceof ApiFailure && x.code === "name_invalid") setNameErr(x.message);
      else setError(x instanceof Error ? x.message : "Das hat nicht geklappt.");
    }
  };

  return (
    <main class="start">
      <Hero compact />
      <form onSubmit={submit} noValidate>
        <div class="grid2 top0">
          <section class="box" aria-labelledby="h-you">
            <h2 id="h-you">
              <span class="n">1</span>Du
            </h2>
            <NameField value={name} onInput={setName} onDice={setEmoji} error={nameErr} />
            <details class="more">
              <summary>Farbe &amp; Emoji</summary>
              <AvatarPicker color={color} emoji={emoji} onColor={setColor} onEmoji={setEmoji} />
            </details>
          </section>
          <section class="box" aria-labelledby="h-room">
            <h2 id="h-room">
              <span class="n">2</span>Raum
            </h2>
            <div class="field">
              <label class="lbl" for="room-title">
                Titel <span class="opt">(optional)</span>
              </label>
              <input
                id="room-title"
                class="inp"
                value={title}
                maxLength={TITLE_MAX}
                placeholder="z. B. Jour fixe Vertrieb"
                data-testid="title-input"
                onInput={(e) => setTitle(e.currentTarget.value)}
              />
            </div>
            <fieldset class="seg">
              <legend class="lbl">Kartengröße</legend>
              {([5, 4, 3] as const).map((s) => (
                <label key={s} class="seg-opt">
                  <input
                    type="radio"
                    name="size"
                    checked={size === s}
                    data-testid={`size-${s}`}
                    onChange={() => chooseSize(s)}
                  />
                  <span>
                    {s}×{s}
                    <small>{s === 5 ? "Klassiker" : s === 4 ? "Kompakt" : "Schnell"}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            {size % 2 === 1 ? (
              <label class="check">
                <input
                  type="checkbox"
                  checked={free}
                  data-testid="free-center"
                  onChange={(e) => {
                    setTouched(true);
                    setFree(e.currentTarget.checked);
                  }}
                />
                Freifeld in der Mitte („Bullshitfreie Zone“)
              </label>
            ) : (
              <p class="note">4×4 hat keine Mitte – also kein Freifeld.</p>
            )}
          </section>
        </div>

        <section class="box terms" aria-labelledby="h-terms">
          <h2 id="h-terms">
            <span class="n">3</span>Begriffe
          </h2>
          <div class="legend-chips">
            <span>
              <i class="lg std" />
              Standard
            </span>
            <span>
              <i class="lg off" />
              abgewählt
            </span>
            <span
              class={`counter${tooFew ? " bad" : active < recommended ? " warn" : ""}`}
              role="status"
              data-testid="term-counter"
            >
              {cfg ? `${active} Begriffe aktiv (min. ${need})` : "…"}
            </span>
          </div>
          {!cfg &&
            (cfgState.kind === "error" ? (
              <div class="cfg-state" role="alert" data-testid="config-error">
                <p class="err">Die Begriffsliste konnte nicht geladen werden. {cfgState.message}</p>
                <button type="button" class="btn ghost sm" onClick={() => void loadConfig()}>
                  Nochmal versuchen
                </button>
              </div>
            ) : (
              <p class="cfg-state muted" aria-busy="true" data-testid="config-loading">
                Lade Standardbegriffe <span class="dots" aria-hidden="true" />
              </p>
            ))}
          {categories.map((cat) => {
            const catTerms = terms.filter((t) => t.category === cat.id);
            const on = catTerms.filter((t) => !disabled.has(t.id)).length;
            const open = isOpen(cat.id);
            return (
              <div key={cat.id} class="cat" role="group" aria-labelledby={`cat-${cat.id}`}>
                <div class="cat-h">
                  <button
                    type="button"
                    class="cat-toggle"
                    id={`cat-${cat.id}`}
                    aria-expanded={open}
                    aria-controls={`cat-chips-${cat.id}`}
                    onClick={() => toggleCat(cat.id)}
                  >
                    <span class="chev" aria-hidden="true">
                      ▸
                    </span>
                    {cat.label}{" "}
                    <small>
                      {on}/{catTerms.length}
                    </small>
                  </button>
                  <div class="cat-tools">
                    <button
                      type="button"
                      class="btn ghost xs"
                      disabled={on === catTerms.length}
                      onClick={() => setCategory(cat.id, true)}
                    >
                      Alle<span class="sr"> {cat.label}</span>
                    </button>
                    <button
                      type="button"
                      class="btn ghost xs"
                      disabled={on === 0}
                      onClick={() => setCategory(cat.id, false)}
                    >
                      Keine<span class="sr"> {cat.label}</span>
                    </button>
                  </div>
                </div>
                {open && (
                  <div class="chips" id={`cat-chips-${cat.id}`}>
                    {catTerms.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        class="chip"
                        aria-pressed={!disabled.has(t.id)}
                        onClick={() => toggle(t.id)}
                      >
                        {t.text}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          <div class="field custom">
            <label class="lbl" for="custom-terms">
              Eigene Begriffe – einer pro Zeile
            </label>
            <textarea
              id="custom-terms"
              class="inp ta"
              rows={5}
              value={customText}
              placeholder={"Das klären wir im Nachgang\nWir sind doch alle ein Team"}
              data-testid="custom-terms"
              onInput={(e) => setCustomText(e.currentTarget.value)}
            />
            <p class="note">
              {custom.valid.length} eigene{custom.valid.length === 1 ? "r" : ""} Begriff
              {custom.valid.length === 1 ? "" : "e"} · je {TERM_MIN}–{TERM_MAX} Zeichen · max. {MAX_CUSTOM_TERMS}
            </p>
            {custom.issues.length > 0 && (
              <ul class="issues" aria-label="Diese Zeilen werden ignoriert">
                {custom.issues.map((i, k) => (
                  <li key={`${k}-${i.text}`}>
                    <q>{i.text}</q> – {i.reason}
                    {i.enableId && (
                      <button type="button" class="btn ghost xs" onClick={() => toggle(i.enableId!)}>
                        wieder aktivieren
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {tooFew ? (
            <p class="err" role="alert">
              Für {size}×{size} braucht es mindestens {need} Begriffe – aktiviere oder ergänze noch {need - active}.
            </p>
          ) : (
            active < recommended && (
              <p class="warn">
                Tipp: Unter {recommended} Begriffen ähneln sich die Karten stark und alle bingoen fast gleichzeitig.
              </p>
            )
          )}
        </section>

        {error && (
          <p class="err big-err" role="alert">
            {error}
          </p>
        )}
        <div class="create-actions">
          <a class="btn ghost sm" href="/" onClick={linkHandler("/")}>
            ‹ Zurück
          </a>
          <button class="btn pink" type="submit" disabled={busy || tooFew || !cfg} data-testid="create-submit">
            {busy ? "Eröffne …" : "Raum eröffnen 🎰"}
          </button>
        </div>
      </form>
    </main>
  );
}
