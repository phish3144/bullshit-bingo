// Admin area ("Hallenaufsicht", docs/PLAN.md §17): password login, then rooms, terms, leaderboard, defaults.
import { useEffect, useRef, useState } from "preact/hooks";
import { Sign } from "../components/Sign";
import { ApiFailure } from "../net/http";
import { linkHandler } from "../router";
import { adminLogin, adminLogout, adminNotice, adminToken } from "../state/admin";
import { BoardTab } from "./admin/BoardTab";
import { DefaultsTab } from "./admin/DefaultsTab";
import { RoomsTab } from "./admin/RoomsTab";
import { TermsTab } from "./admin/TermsTab";

const TABS = [
  { id: "raeume", label: "Räume", icon: "🚪" },
  { id: "begriffe", label: "Begriffe", icon: "🏷️" },
  { id: "rangliste", label: "Rangliste", icon: "🏆" },
  { id: "standardwerte", label: "Standardwerte", icon: "⚙️" },
] as const;
type TabId = (typeof TABS)[number]["id"];

function tabFromHash(): TabId {
  const h = location.hash.slice(1);
  return (TABS.find((t) => t.id === h)?.id ?? "raeume") as TabId;
}

function AdminLogin() {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; disabled?: boolean } | null>(null);
  const notice = adminNotice.value;
  const submit = async (e: Event) => {
    e.preventDefault();
    if (!password) {
      setError({ text: "Bitte gib das Admin-Passwort ein." });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await adminLogin(password);
    } catch (x) {
      setBusy(false);
      if (x instanceof ApiFailure && (x.status === 503 || x.code === "admin_disabled")) {
        setError({ text: "Admin-Passwort ist nicht gesetzt.", disabled: true });
      } else if (x instanceof ApiFailure && x.status === 401) {
        setError({ text: "Falsches Passwort." });
      } else {
        setError({ text: x instanceof Error ? x.message : "Anmeldung fehlgeschlagen." });
      }
    }
  };
  return (
    <main class="admin admin-login">
      <a href="/" class="brand" onClick={linkHandler("/")} title="Zur Startseite">
        <Sign size="bar" />
      </a>
      <section class="box" aria-labelledby="h-admin-login" data-testid="admin-login">
        <h2 id="h-admin-login">Hallenaufsicht</h2>
        <p class="note lead">Admin-Bereich: Begriffe, Räume, Rangliste und Standardwerte verwalten.</p>
        {notice && (
          <p class="notice" role="status" data-testid="admin-notice">
            {notice}
          </p>
        )}
        <form onSubmit={submit} noValidate>
          <div class="field">
            <label class="lbl" for="admin-pw">
              Passwort
            </label>
            <input
              id="admin-pw"
              class="inp"
              type="password"
              autoComplete="current-password"
              value={password}
              autoFocus
              aria-invalid={error && !error.disabled ? "true" : undefined}
              aria-describedby={error ? "admin-pw-err" : undefined}
              data-testid="admin-password"
              onInput={(e) => setPassword(e.currentTarget.value)}
            />
          </div>
          {error && (
            <div id="admin-pw-err" role="alert" data-testid="admin-login-error">
              <p class="err">{error.text}</p>
              {error.disabled && (
                <p class="note">
                  Der Admin-Bereich ist aus, solange das Secret <code>ADMIN_PASSWORD</code> fehlt. Lokal steht es in{" "}
                  <code>.dev.vars</code>, live setzt man es mit <code>wrangler secret put ADMIN_PASSWORD</code>.
                </p>
              )}
            </div>
          )}
          <button type="submit" class="btn wide" disabled={busy} data-testid="admin-submit">
            {busy ? "Prüfe …" : "Anmelden"}
          </button>
        </form>
      </section>
      <p class="note center">
        <a href="/" onClick={linkHandler("/")}>
          ‹ Zur Startseite
        </a>
      </p>
    </main>
  );
}

function AdminPanel() {
  const [tab, setTab] = useState<TabId>(tabFromHash);
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const select = (id: TabId, focus = false) => {
    setTab(id);
    history.replaceState(null, "", `${location.pathname}${location.search}#${id}`);
    if (focus) tabsRef.current?.querySelector<HTMLElement>(`#tab-${id}`)?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === tab);
    let next = -1;
    if (e.key === "ArrowRight") next = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    select(TABS[next]!.id, true);
  };
  return (
    <div class="admin">
      <header class="adm-top">
        <div class="adm-top-in">
          <a href="/" class="brand" onClick={linkHandler("/")} title="Zur Startseite">
            <Sign size="bar" />
          </a>
          <span class="adm-badge">Admin</span>
          <span class="spacer" />
          <button type="button" class="btn ghost sm" data-testid="admin-logout" onClick={() => adminLogout()}>
            Abmelden
          </button>
        </div>
        <div class="adm-tabs" role="tablist" aria-label="Admin-Bereiche" ref={tabsRef} onKeyDown={onKey}>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              data-testid={`admin-tab-${t.id}`}
              onClick={() => select(t.id)}
            >
              <span aria-hidden="true">{t.icon}</span> {t.label}
            </button>
          ))}
        </div>
      </header>
      <main class="adm-main">
        <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={-1}>
          {tab === "raeume" && <RoomsTab />}
          {tab === "begriffe" && <TermsTab />}
          {tab === "rangliste" && <BoardTab />}
          {tab === "standardwerte" && <DefaultsTab />}
        </div>
      </main>
    </div>
  );
}

export function Admin() {
  return adminToken.value ? <AdminPanel /> : <AdminLogin />;
}
