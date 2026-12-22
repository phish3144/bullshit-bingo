// Admin: global default term list (enable/disable, edit text and category, add, delete own terms).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { GlobalTerm } from "../../../shared/api";
import type { TermCategory } from "../../../shared/data/default-terms.de";
import { MAX_GLOBAL_ACTIVE_TERMS, TERM_MAX_LENGTH, termKey, validateTerm } from "../../../shared/terms";
import { ConfirmDialog } from "../../components/Confirm";
import { adminApi } from "../../net/http";
import { AdminSessionExpired, adminCall, adminError } from "../../state/admin";
import { config, loadConfig } from "../../state/hall";
import { toast } from "../../state/ui";

type Category = { id: TermCategory; label: string };

/** Category ids and labels come from GET /api/config (keeps the bundled default list out of the client). */
function useCategories(terms: GlobalTerm[] | null): Category[] {
  useEffect(() => {
    if (!config.value.data) void loadConfig();
  }, []);
  const fromConfig = config.value.data?.categories;
  const failed = config.value.kind === "error";
  return useMemo(() => {
    if (!fromConfig && !failed) return []; // still loading: avoid flashing raw ids as labels
    const list: Category[] = fromConfig ? [...fromConfig] : [];
    for (const t of terms ?? [])
      if (!list.some((c) => c.id === t.category)) list.push({ id: t.category, label: t.category });
    return list;
  }, [fromConfig, failed, terms]);
}

function CategorySelect({
  id,
  value,
  categories,
  onChange,
  testid,
}: {
  id: string;
  value: TermCategory;
  categories: Category[];
  onChange: (c: TermCategory) => void;
  testid?: string;
}) {
  return (
    <select
      id={id}
      class="inp sel"
      value={value}
      data-testid={testid}
      onChange={(e) => onChange(e.currentTarget.value as TermCategory)}
    >
      {categories.map((c) => (
        <option key={c.id} value={c.id}>
          {c.label}
        </option>
      ))}
    </select>
  );
}

function EditForm({
  term,
  categories,
  onSave,
  onCancel,
}: {
  term: GlobalTerm;
  categories: Category[];
  onSave: (text: string, category: TermCategory) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [text, setText] = useState(term.text);
  const [cat, setCat] = useState<TermCategory>(term.category);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  return (
    <form
      class="term-edit"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        const check = validateTerm(text);
        if (!check.ok) {
          setErr(check.message);
          return;
        }
        setBusy(true);
        const msg = await onSave(check.text, cat);
        setBusy(false);
        setErr(msg);
      }}
    >
      <label class="sr" for={`edit-${term.id}`}>
        Text von „{term.text}“
      </label>
      <input
        id={`edit-${term.id}`}
        ref={input}
        class="inp sm-inp"
        value={text}
        maxLength={TERM_MAX_LENGTH * 2}
        aria-invalid={err ? "true" : undefined}
        data-testid="term-edit-input"
        onInput={(e) => {
          setText(e.currentTarget.value);
          setErr(null);
        }}
      />
      <label class="sr" for={`edit-cat-${term.id}`}>
        Kategorie
      </label>
      <CategorySelect
        id={`edit-cat-${term.id}`}
        value={cat}
        categories={categories}
        onChange={setCat}
        testid="term-edit-category"
      />
      <span class="term-edit-acts">
        <button type="submit" class="btn xs" disabled={busy} data-testid="term-edit-save">
          Speichern
        </button>
        <button type="button" class="btn ghost xs" onClick={onCancel}>
          Abbrechen
        </button>
      </span>
      {err && (
        <p class="err term-err" role="alert">
          {err}
        </p>
      )}
    </form>
  );
}

export function TermsTab() {
  const [terms, setTerms] = useState<GlobalTerm[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [newText, setNewText] = useState("");
  const [newCat, setNewCat] = useState<TermCategory>("buzz");
  const [addErr, setAddErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [rowErr, setRowErr] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [del, setDel] = useState<GlobalTerm | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const categories = useCategories(terms);

  const load = async () => {
    setLoadErr(null);
    try {
      setTerms((await adminCall((t) => adminApi.terms(t))).terms);
    } catch (e) {
      const msg = adminError(e);
      if (msg) setLoadErr(msg);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const setErrFor = (id: string, msg: string | null) =>
    setRowErr((prev) => {
      const next = { ...prev };
      if (msg) next[id] = msg;
      else delete next[id];
      return next;
    });
  const replace = (term: GlobalTerm) => setTerms((prev) => prev?.map((t) => (t.id === term.id ? term : t)) ?? null);
  const focusLater = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus());

  const active = terms?.filter((t) => t.enabled).length ?? 0;
  const atMax = active >= MAX_GLOBAL_ACTIVE_TERMS;
  const q = termKey(filter);
  const shown = useMemo(() => (terms && q ? terms.filter((t) => termKey(t.text).includes(q)) : terms), [terms, q]);

  const toggle = async (t: GlobalTerm) => {
    setBusyId(t.id);
    setErrFor(t.id, null);
    try {
      replace((await adminCall((tok) => adminApi.patchTerm(tok, t.id, { enabled: !t.enabled }))).term);
    } catch (e) {
      const msg = adminError(e);
      if (msg) setErrFor(t.id, msg);
    } finally {
      setBusyId(null);
    }
  };

  const save = async (t: GlobalTerm, text: string, category: TermCategory): Promise<string | null> => {
    if (text === t.text && category === t.category) {
      setEditing(null);
      focusLater(`term-edit-${t.id}`);
      return null;
    }
    if (terms?.some((o) => o.id !== t.id && termKey(o.text) === termKey(text)))
      return `„${text}“ steht schon in der Liste.`;
    try {
      const req = { ...(text !== t.text ? { text } : {}), ...(category !== t.category ? { category } : {}) };
      const { term } = await adminCall((tok) => adminApi.patchTerm(tok, t.id, req));
      replace(term);
      setEditing(null);
      setErrFor(t.id, null);
      if (term.category !== t.category) {
        setClosed((prev) => new Set([...prev].filter((c) => c !== term.category)));
        const label = categories.find((c) => c.id === term.category)?.label ?? term.category;
        toast(`„${term.text}“ steht jetzt unter ${label}.`, "success");
      }
      focusLater(`term-edit-${t.id}`);
      return null;
    } catch (e) {
      if (e instanceof AdminSessionExpired) return null;
      return adminError(e);
    }
  };

  const add = async (e: Event) => {
    e.preventDefault();
    const check = validateTerm(newText);
    if (!check.ok) {
      setAddErr(check.message);
      return;
    }
    if (terms?.some((t) => termKey(t.text) === check.key)) {
      setAddErr(`„${check.text}“ steht schon in der Liste.`);
      return;
    }
    if (atMax) {
      setAddErr(`Schon ${MAX_GLOBAL_ACTIVE_TERMS} aktive Begriffe – erst einen deaktivieren.`);
      return;
    }
    setAdding(true);
    setAddErr(null);
    try {
      const { term } = await adminCall((tok) => adminApi.addTerm(tok, { text: check.text, category: newCat }));
      setTerms((prev) => [...(prev ?? []), term]);
      setNewText("");
      setFresh(term.id);
      setClosed((prev) => new Set([...prev].filter((c) => c !== term.category)));
      toast(`„${term.text}“ hinzugefügt.`, "success");
    } catch (x) {
      const msg = adminError(x);
      if (msg) setAddErr(msg);
    } finally {
      setAdding(false);
    }
  };

  const toggleCat = (id: string) => {
    const next = new Set(closed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setClosed(next);
  };

  return (
    <div class="adm-terms">
      <section class="box" aria-labelledby="h-add-term">
        <div class="adm-sec-h">
          <h2 id="h-add-term">Standard-Begriffe</h2>
          <span
            class={`adm-count${atMax ? " bad" : ""}`}
            role="status"
            data-testid="admin-term-counter"
            title="Aktive Begriffe in der Standardliste"
          >
            {terms ? `${active} aktiv (max. ${MAX_GLOBAL_ACTIVE_TERMS})` : "…"}
          </span>
        </div>
        <p class="note lead">
          Diese Liste sehen Hosts beim Erstellen eines Raums. Änderungen gelten für neue Räume (nach spätestens etwa 15
          Sekunden), laufende bleiben, wie sie sind.
        </p>
        <form class="term-add" onSubmit={add} noValidate>
          <div class="field grow">
            <label class="lbl" for="new-term">
              Neuer Begriff
            </label>
            <input
              id="new-term"
              class="inp"
              value={newText}
              placeholder="z. B. Das nehmen wir ins nächste Quartal"
              aria-invalid={addErr ? "true" : undefined}
              aria-describedby={addErr ? "new-term-err" : undefined}
              data-testid="admin-new-term"
              onInput={(e) => {
                setNewText(e.currentTarget.value);
                setAddErr(null);
              }}
            />
          </div>
          <div class="field">
            <label class="lbl" for="new-term-cat">
              Kategorie
            </label>
            <CategorySelect
              id="new-term-cat"
              value={newCat}
              categories={categories}
              onChange={setNewCat}
              testid="admin-new-term-category"
            />
          </div>
          <button type="submit" class="btn" disabled={adding || !terms} data-testid="admin-add-term">
            {adding ? "Speichere …" : "+ Hinzufügen"}
          </button>
        </form>
        {addErr && (
          <p class="err" id="new-term-err" role="alert">
            {addErr}
          </p>
        )}
      </section>

      <section class="box" aria-label="Begriffe nach Kategorie">
        <div class="field term-filter">
          <label class="lbl" for="term-filter">
            Suchen
          </label>
          <input
            id="term-filter"
            class="inp"
            type="search"
            value={filter}
            placeholder="Begriff suchen …"
            onInput={(e) => setFilter(e.currentTarget.value)}
          />
        </div>
        {loadErr && (
          <div role="alert">
            <p class="err">{loadErr}</p>
            <button type="button" class="btn ghost sm" onClick={() => void load()}>
              Nochmal versuchen
            </button>
          </div>
        )}
        {!shown || categories.length === 0 ? (
          !loadErr && (
            <p class="muted" aria-busy="true">
              Lade Begriffe <span class="dots" aria-hidden="true" />
            </p>
          )
        ) : shown.length === 0 ? (
          <p class="muted">Kein Begriff passt zu „{filter}“.</p>
        ) : (
          categories.map((cat) => {
            const list = shown.filter((t) => t.category === cat.id);
            if (list.length === 0) return null;
            const all = terms!.filter((t) => t.category === cat.id);
            const on = all.filter((t) => t.enabled).length;
            const open = q !== "" || !closed.has(cat.id);
            return (
              <div key={cat.id} class="cat adm-cat" data-testid={`admin-cat-${cat.id}`}>
                <div class="cat-h">
                  <button
                    type="button"
                    class="cat-toggle"
                    aria-expanded={open}
                    aria-controls={`adm-cat-${cat.id}`}
                    onClick={() => toggleCat(cat.id)}
                  >
                    <span class="chev" aria-hidden="true">
                      ▸
                    </span>
                    {cat.label}{" "}
                    <small>
                      {on}/{all.length} aktiv
                    </small>
                  </button>
                </div>
                {open && (
                  <ul class="term-list" id={`adm-cat-${cat.id}`}>
                    {list.map((t) => (
                      <li
                        key={t.id}
                        class={`term-row${t.enabled ? "" : " off"}${fresh === t.id ? " fresh" : ""}`}
                        data-testid="admin-term"
                        data-term-id={t.id}
                      >
                        <button
                          type="button"
                          role="switch"
                          class="switch"
                          aria-checked={t.enabled}
                          disabled={busyId === t.id}
                          data-testid="term-switch"
                          onClick={() => void toggle(t)}
                        >
                          <span class="track" aria-hidden="true" />
                          <span class="sr">„{t.text}“ aktiv</span>
                        </button>
                        {editing === t.id ? (
                          <EditForm
                            term={t}
                            categories={categories}
                            onCancel={() => {
                              setEditing(null);
                              focusLater(`term-edit-${t.id}`);
                            }}
                            onSave={(text, c) => save(t, text, c)}
                          />
                        ) : (
                          <>
                            <span class="term-text">
                              {t.text}
                              {t.source === "admin" && <span class="adm-tag">eigener</span>}
                            </span>
                            <span class="term-acts">
                              <button
                                type="button"
                                class="btn ghost xs"
                                id={`term-edit-${t.id}`}
                                aria-label={`„${t.text}“ bearbeiten`}
                                onClick={() => setEditing(t.id)}
                              >
                                <span aria-hidden="true">✏️</span>
                                <span class="btn-txt" aria-hidden="true">
                                  Bearbeiten
                                </span>
                              </button>
                              {t.source === "admin" && (
                                <button
                                  type="button"
                                  class="btn ghost xs danger"
                                  aria-label={`„${t.text}“ löschen`}
                                  onClick={() => setDel(t)}
                                >
                                  <span aria-hidden="true">🗑️</span>
                                  <span class="btn-txt" aria-hidden="true">
                                    Löschen
                                  </span>
                                </button>
                              )}
                            </span>
                          </>
                        )}
                        {rowErr[t.id] && (
                          <p class="err term-err" role="alert">
                            {rowErr[t.id]}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })
        )}
      </section>

      <ConfirmDialog
        open={del !== null}
        title="Begriff löschen?"
        confirmLabel="Löschen"
        danger
        testid="dialog-delete-term"
        onClose={() => setDel(null)}
        onConfirm={async () => {
          if (!del) return null;
          try {
            await adminCall((tok) => adminApi.deleteTerm(tok, del.id));
            setTerms((prev) => prev?.filter((t) => t.id !== del.id) ?? null);
            toast(`„${del.text}“ gelöscht.`, "success");
            return null;
          } catch (e) {
            if (e instanceof AdminSessionExpired) return null;
            return adminError(e);
          }
        }}
      >
        <p>
          „{del?.text}“ verschwindet aus der Standardliste. Laufende Räume behalten ihn. Nur deaktivieren geht auch.
        </p>
      </ConfirmDialog>
    </div>
  );
}
