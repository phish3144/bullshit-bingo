// DEV ONLY: the "Halle" part of the mock backend (config, room list, leaderboard, admin).
// Imported only by mock.ts, which itself is only loaded behind `import.meta.env.DEV` + `?mock`.
// Admin password in the mock: "dev-admin" (like .dev.vars). __bsbMock.adminDisabled(true) simulates a missing secret.
import {
  type AdminMergeRequest,
  type AdminRoomResponse,
  type AdminTermCreate,
  type AdminTermPatch,
  GLOBAL_DEFAULTS_INITIAL,
  type GlobalDefaults,
  type GlobalTerm,
  LEADERBOARD_POINTS,
  type LeaderboardEntry,
  type RoomListing,
} from "../../shared/api";
import { ACTIVE_DEFAULT_TERMS, TERM_CATEGORIES } from "../../shared/data/default-terms.de";
import { nameKey } from "../../shared/names";
import { MAX_GLOBAL_ACTIVE_TERMS, termKey, validateTerm } from "../../shared/terms";

interface HallState {
  terms: GlobalTerm[];
  defaults: GlobalDefaults;
  board: Record<string, LeaderboardEntry>;
  counted: string[];
  tokens: Record<string, number>;
  adminDisabled?: boolean;
}

const KEY = "bsb:mock:hall:v1";

function fresh(): HallState {
  return {
    terms: ACTIVE_DEFAULT_TERMS.map((t) => ({
      id: t.id,
      text: t.text,
      category: t.category,
      source: "default",
      enabled: true,
    })),
    defaults: { ...GLOBAL_DEFAULTS_INITIAL },
    board: {},
    counted: [],
    tokens: {},
  };
}

export const hall: HallState = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as HallState | null;
    return v?.terms ? v : fresh();
  } catch {
    return fresh();
  }
})();

export function saveHall(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(hall));
  } catch {
    // ignore
  }
}

export function enabledTerms(): GlobalTerm[] {
  return hall.terms.filter((t) => t.enabled);
}

/** Bridge into mock.ts for the room-specific admin actions. */
export interface RoomsBridge {
  list(): RoomListing[];
  detail(code: string): AdminRoomResponse | null;
  close(code: string): boolean;
  kick(code: string, playerId: string): boolean;
}

export function recordBingo(
  code: string,
  round: number,
  playerId: string,
  name: string,
  place: number,
  players: number,
) {
  if (players < hall.defaults.minPlayersForLeaderboard) return;
  const id = `${code}:${round}:${playerId}`;
  if (hall.counted.includes(id)) return;
  hall.counted = [...hall.counted.slice(-1999), id];
  const key = nameKey(name);
  const e = hall.board[key] ?? { key, name, points: 0, wins: 0, seconds: 0, thirds: 0, bingos: 0, lastAt: 0 };
  e.name = name;
  e.points += LEADERBOARD_POINTS[place - 1] ?? 0;
  if (place === 1) e.wins++;
  if (place === 2) e.seconds++;
  if (place === 3) e.thirds++;
  e.bingos++;
  e.lastAt = Date.now();
  hall.board[key] = e;
  saveHall();
}

function sortedBoard(): LeaderboardEntry[] {
  return Object.values(hall.board)
    .sort((a, b) => b.points - a.points || b.wins - a.wins || b.bingos - a.bingos || a.lastAt - b.lastAt)
    .slice(0, 100);
}

/** Demo leaderboard for screenshots (only fills an empty board). */
export function seedBoard(): void {
  if (Object.keys(hall.board).length > 0) return;
  const now = Date.now();
  const demo: [string, number, number, number, number][] = [
    ["Proaktiver Pinguin", 7, 2, 1, 3],
    ["Anna", 5, 1, 2, 0],
    ["Kevin aus dem Vertrieb", 4, 0, 2, 1],
    ["Agile Ameise", 3, 0, 1, 2],
    ["Ben", 2, 1, 0, 3],
    ["Zertifiziertes Zebra", 1, 0, 0, 1],
    ["Hilde", 0, 1, 1, 0],
    ["Disruptiver Dachs", 0, 0, 1, 4],
  ];
  demo.forEach(([name, wins, seconds, thirds, rest], i) => {
    const key = nameKey(name);
    hall.board[key] = {
      key,
      name,
      wins,
      seconds,
      thirds,
      points: wins * 3 + seconds * 2 + thirds,
      bingos: wins + seconds + thirds + rest,
      lastAt: now - (i + 1) * 47 * 60_000,
    };
  });
  saveHall();
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const fail = (status: number, error: string, message: string) => json(status, { error, message });
const noContent = () => new Response(null, { status: 204 });
const randId = (p: string) => p + Math.random().toString(36).slice(2, 10);

function checkText(text: unknown, exceptId?: string): { ok: true; text: string } | { ok: false; res: Response } {
  if (typeof text !== "string") return { ok: false, res: fail(400, "bad_request", "Text fehlt.") };
  const check = validateTerm(text);
  if (!check.ok) return { ok: false, res: fail(400, "terms_invalid", check.message) };
  if (hall.terms.some((t) => t.id !== exceptId && termKey(t.text) === check.key))
    return { ok: false, res: fail(400, "terms_invalid", `„${check.text}“ steht schon drin.`) };
  return { ok: true, text: check.text };
}

const isCategory = (c: unknown) => TERM_CATEGORIES.some((x) => x.id === c);
const tooMany = () =>
  fail(
    400,
    "terms_invalid",
    `Höchstens ${MAX_GLOBAL_ACTIVE_TERMS} aktive Standardbegriffe. Deaktiviere zuerst einen anderen.`,
  );

/** Handles hall routes; returns null for everything else. */
export function hallFetch(
  path: string,
  method: string,
  body: unknown,
  headers: Headers,
  rooms: RoomsBridge,
): Response | null {
  if (method === "GET" && path === "/api/config") {
    return json(200, {
      terms: enabledTerms().map(({ id, text, category }) => ({ id, text, category })),
      categories: TERM_CATEGORIES,
      defaults: hall.defaults,
    });
  }
  if (method === "GET" && path === "/api/rooms") return json(200, { rooms: rooms.list() });
  if (method === "GET" && path === "/api/leaderboard")
    return json(200, { entries: sortedBoard(), minPlayers: hall.defaults.minPlayersForLeaderboard });
  if (!path.startsWith("/api/admin/")) return null;

  if (path === "/api/admin/login" && method === "POST") {
    if (hall.adminDisabled) return fail(503, "admin_disabled", "Der Admin-Bereich ist noch nicht eingerichtet.");
    if ((body as { password?: string } | null)?.password !== "dev-admin")
      return fail(401, "not_authenticated", "Falsches Passwort.");
    const token = randId("adm_") + randId("");
    const expiresAt = Date.now() + 12 * 3600_000;
    hall.tokens[token] = expiresAt;
    saveHall();
    return json(200, { token, expiresAt });
  }
  const token = /^Bearer (.+)$/.exec(headers.get("authorization") ?? "")?.[1];
  if (!token || !(hall.tokens[token] && hall.tokens[token] > Date.now()))
    return fail(401, "not_authenticated", "Bitte als Admin anmelden.");

  let m = /^\/api\/admin\/rooms\/([^/]+)(?:\/(close|kick))?$/.exec(path);
  if (m) {
    const code = decodeURIComponent(m[1]!).toUpperCase().replace(/-/g, "");
    if (!m[2] && method === "GET") {
      const d = rooms.detail(code);
      return d ? json(200, d) : fail(404, "not_found", "Diesen Raum gibt es nicht (mehr).");
    }
    if (m[2] === "close" && method === "POST")
      return rooms.close(code) ? noContent() : fail(404, "not_found", "Diesen Raum gibt es nicht (mehr).");
    if (m[2] === "kick" && method === "POST") {
      const id = (body as { playerId?: string } | null)?.playerId ?? "";
      return rooms.kick(code, id) ? noContent() : fail(404, "not_found", "Spieler oder Raum nicht gefunden.");
    }
  }

  if (path === "/api/admin/terms" && method === "GET") return json(200, { terms: hall.terms });
  if (path === "/api/admin/terms" && method === "POST") {
    const req = body as AdminTermCreate;
    const t = checkText(req?.text);
    if (!t.ok) return t.res;
    if (!isCategory(req.category)) return fail(400, "bad_request", "Unbekannte Kategorie.");
    if (enabledTerms().length >= MAX_GLOBAL_ACTIVE_TERMS) return tooMany();
    const term: GlobalTerm = { id: randId("a_"), text: t.text, category: req.category, source: "admin", enabled: true };
    hall.terms.push(term);
    saveHall();
    return json(201, { term });
  }
  m = /^\/api\/admin\/terms\/([^/]+)$/.exec(path);
  if (m) {
    const id = decodeURIComponent(m[1]!);
    const term = hall.terms.find((t) => t.id === id);
    if (!term) return fail(404, "not_found", "Diesen Begriff gibt es nicht (mehr).");
    if (method === "PATCH") {
      const req = body as AdminTermPatch;
      if (req.text !== undefined) {
        const t = checkText(req.text, id);
        if (!t.ok) return t.res;
        term.text = t.text;
      }
      if (req.category !== undefined) {
        if (!isCategory(req.category)) return fail(400, "bad_request", "Unbekannte Kategorie.");
        term.category = req.category;
      }
      if (req.enabled !== undefined) {
        if (req.enabled && !term.enabled && enabledTerms().length >= MAX_GLOBAL_ACTIVE_TERMS) return tooMany();
        term.enabled = req.enabled;
      }
      saveHall();
      return json(200, { term });
    }
    if (method === "DELETE") {
      if (term.source !== "admin")
        return fail(400, "bad_request", "Eingebaute Standardbegriffe lassen sich nicht löschen – nur deaktivieren.");
      hall.terms = hall.terms.filter((t) => t.id !== id);
      saveHall();
      return noContent();
    }
  }

  if (path === "/api/admin/settings" && method === "GET") return json(200, hall.defaults);
  if (path === "/api/admin/settings" && method === "PUT") {
    const req = (body ?? {}) as Partial<GlobalDefaults>;
    const next = { ...hall.defaults, ...req };
    const int = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
    if (
      ![3, 4, 5].includes(next.cardSize) ||
      typeof next.freeCenter !== "boolean" ||
      !int(next.maxPlayers, 2, 100) ||
      !int(next.roomTtlHours, 1, 168) ||
      !int(next.minPlayersForLeaderboard, 1, 10)
    )
      return fail(400, "bad_request", "Mindestens ein Wert liegt außerhalb der erlaubten Grenzen.");
    hall.defaults = next;
    saveHall();
    return json(200, next);
  }

  m = /^\/api\/admin\/leaderboard\/([^/]+)$/.exec(path);
  if (path === "/api/admin/leaderboard/reset" && method === "POST") {
    hall.board = {};
    saveHall();
    return noContent();
  }
  if (path === "/api/admin/leaderboard/merge" && method === "POST") {
    const req = body as AdminMergeRequest;
    const from = hall.board[req?.from];
    const into = hall.board[req?.into];
    if (!from || !into) return fail(404, "not_found", "Eintrag nicht gefunden.");
    if (from === into) return fail(400, "bad_request", "Ein Eintrag lässt sich nicht mit sich selbst zusammenführen.");
    into.points += from.points;
    into.wins += from.wins;
    into.seconds += from.seconds;
    into.thirds += from.thirds;
    into.bingos += from.bingos;
    into.lastAt = Math.max(into.lastAt, from.lastAt);
    delete hall.board[req.from];
    saveHall();
    return json(200, { entry: into });
  }
  if (m && method === "DELETE") {
    const key = decodeURIComponent(m[1]!);
    if (!hall.board[key]) return fail(404, "not_found", "Eintrag nicht gefunden.");
    delete hall.board[key];
    saveHall();
    return noContent();
  }
  return fail(404, "not_found", "Unbekannter Admin-Endpunkt (Mock).");
}
