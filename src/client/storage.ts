// Per-room identity (token) and small device preferences. See docs/PLAN.md §3.3.
// Falls back to sessionStorage if localStorage is blocked (reload works, new tab does not).
import { ADMIN_TOKEN_KEY, LAST_IDENTITY_KEY, type LastIdentity, type StoredIdentity, storageKey } from "../shared/api";

const IDENTITY_PREFIX = "bsb:v1:room:";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function pickStorage(): Storage | null {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try {
      const s = window[name];
      const probe = "bsb:probe";
      s.setItem(probe, "1");
      s.removeItem(probe);
      return s;
    } catch {
      // blocked (private mode, policy) → try the next one
    }
  }
  return null;
}

const store = pickStorage();
const memory = new Map<string, string>();

function get(key: string): string | null {
  try {
    return store ? store.getItem(key) : (memory.get(key) ?? null);
  } catch {
    return memory.get(key) ?? null;
  }
}

function set(key: string, value: string): void {
  try {
    if (store) store.setItem(key, value);
    else memory.set(key, value);
  } catch {
    memory.set(key, value);
  }
}

function remove(key: string): void {
  try {
    store?.removeItem(key);
  } catch {
    // ignore
  }
  memory.delete(key);
}

function isIdentity(v: unknown): v is StoredIdentity {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return typeof o.playerId === "string" && typeof o.token === "string" && typeof o.name === "string";
}

export function loadIdentity(code: string): StoredIdentity | null {
  const raw = get(storageKey(code));
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return isIdentity(v) ? v : null;
  } catch {
    return null;
  }
}

export function saveIdentity(code: string, id: Omit<StoredIdentity, "savedAt">): StoredIdentity {
  const full: StoredIdentity = { playerId: id.playerId, token: id.token, name: id.name, savedAt: Date.now() };
  set(storageKey(code), JSON.stringify(full));
  return full;
}

export function forgetIdentity(code: string): void {
  remove(storageKey(code));
}

/** Drops identities older than 7 days. Called once at app start. */
export function pruneIdentities(now = Date.now()): void {
  if (!store) return;
  try {
    const stale: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key?.startsWith(IDENTITY_PREFIX)) continue;
      try {
        const v = JSON.parse(store.getItem(key) ?? "null") as Partial<StoredIdentity> | null;
        if (!v || typeof v.savedAt !== "number" || now - v.savedAt > MAX_AGE_MS) stale.push(key);
      } catch {
        stale.push(key);
      }
    }
    for (const key of stale) store.removeItem(key);
  } catch {
    // ignore
  }
}

// ---------- Preferences ----------

export interface Profile {
  name: string;
  color: string;
  emoji: string | null;
}

const PROFILE_KEY = "bsb:v1:profile";
const QUIET_KEY = "bsb:v1:quiet";

export function loadProfile(): Profile | null {
  try {
    const v = JSON.parse(get(PROFILE_KEY) ?? "null") as Partial<Profile> | null;
    if (v && typeof v.name === "string" && typeof v.color === "string") {
      return { name: v.name, color: v.color, emoji: typeof v.emoji === "string" ? v.emoji : null };
    }
  } catch {
    // ignore
  }
  return null;
}

/** Also remembers the identity for one-click joins from the room list (LastIdentity). */
export function saveProfile(p: Profile): void {
  set(PROFILE_KEY, JSON.stringify(p));
  const last: LastIdentity = { name: p.name, color: p.color, emoji: p.emoji };
  set(LAST_IDENTITY_KEY, JSON.stringify(last));
}

/** Name/avatar used last (create, join or rename). Falls back to the older profile entry. */
export function loadLastIdentity(): LastIdentity | null {
  try {
    const v = JSON.parse(get(LAST_IDENTITY_KEY) ?? "null") as Partial<LastIdentity> | null;
    if (v && typeof v.name === "string" && v.name.trim()) {
      return {
        name: v.name,
        color: typeof v.color === "string" ? v.color : undefined,
        emoji: typeof v.emoji === "string" ? v.emoji : null,
      };
    }
  } catch {
    // ignore
  }
  return loadProfile();
}

export function loadQuiet(): boolean {
  return get(QUIET_KEY) === "1";
}

export function saveQuiet(on: boolean): void {
  set(QUIET_KEY, on ? "1" : "0");
}

// ---------- Admin token (sessionStorage only: gone when the tab closes) ----------

export interface AdminSession {
  token: string;
  expiresAt: number;
}

let adminMemory: string | null = null;

function session(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function loadAdminSession(now = Date.now()): AdminSession | null {
  let raw: string | null = adminMemory;
  try {
    raw = session()?.getItem(ADMIN_TOKEN_KEY) ?? adminMemory;
  } catch {
    // blocked → memory only
  }
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<AdminSession>;
    if (typeof v.token !== "string" || !v.token) return null;
    if (typeof v.expiresAt === "number" && v.expiresAt <= now) return null;
    return { token: v.token, expiresAt: typeof v.expiresAt === "number" ? v.expiresAt : now + 3600_000 };
  } catch {
    return null;
  }
}

export function saveAdminSession(s: AdminSession): void {
  adminMemory = JSON.stringify(s);
  try {
    session()?.setItem(ADMIN_TOKEN_KEY, adminMemory);
  } catch {
    // memory only
  }
}

export function clearAdminSession(): void {
  adminMemory = null;
  try {
    session()?.removeItem(ADMIN_TOKEN_KEY);
  } catch {
    // ignore
  }
}
