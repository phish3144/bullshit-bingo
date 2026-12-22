// Admin API under /api/admin (see src/shared/api.ts, "Hall" block).
// - ADMIN_PASSWORD secret unset/empty → every admin route answers 503 admin_disabled.
// - POST /login (rate limit RL_ADMIN, 5/min per IP) returns a 12 h token; all other routes need
//   `Authorization: Bearer <token>`, otherwise 401 not_authenticated.
// - No Origin check: no cookies, the token must be sent explicitly. Bodies are JSON with the usual size limit.
// - Term and default changes apply to NEW rooms only; public reads may show them up to MEMO_TTL_MS later.
import { type Context, Hono, type MiddlewareHandler } from "hono";
import type { AdminLoginResponse, AdminTermsResponse } from "../../shared/api";
import type { ErrorCode } from "../../shared/protocol";
import {
  parseAdminKick,
  parseAdminLogin,
  parseAdminMerge,
  parseAdminTermCreate,
  parseAdminTermPatch,
  parseGlobalDefaultsPatch,
} from "../../shared/protocol.schema";
import { parseRoomCode } from "../../shared/roomcode";
import { adminSecret, bearerToken, checkAdminToken, issueAdminToken, passwordMatches } from "../admin/auth";
import { settingsProblemMessage } from "../hall/defaults";
import { invalid, readJson } from "../http/body";
import { rateLimit } from "../http/ratelimit";
import { apiError } from "../http/respond";
import type { RpcResult } from "../rpc";
import { hallStub, roomStub } from "../stubs";
import { readMemos } from "./hall";

type AppEnv = { Bindings: Env };

export const ADMIN_MESSAGES = {
  wrongPassword: "Falsches Passwort.",
  loginRequired: "Bitte als Admin anmelden.",
  expired: "Die Admin-Anmeldung ist abgelaufen. Bitte neu anmelden.",
  playerGone: "Diese Person ist nicht (mehr) im Raum.",
} as const;

function unauthorized(c: Context, message: string): Response {
  c.header("WWW-Authenticate", 'Bearer realm="admin"');
  return apiError(c, "not_authenticated", message, 401);
}

function fail(c: Context, res: Extract<RpcResult<unknown>, { ok: false }>): Response {
  const code: ErrorCode = res.error === "conflict" ? "internal" : res.error;
  return apiError(c, code, res.message);
}

const enabled: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!adminSecret(c.env)) return apiError(c, "admin_disabled");
  await next();
};

const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const secret = adminSecret(c.env);
  if (!secret) return apiError(c, "admin_disabled");
  const token = bearerToken(c.req.header("Authorization"));
  if (!token) return unauthorized(c, ADMIN_MESSAGES.loginRequired);
  const check = await checkAdminToken(token, secret);
  if (check === "expired") return unauthorized(c, ADMIN_MESSAGES.expired);
  if (check !== "ok") return unauthorized(c, ADMIN_MESSAGES.loginRequired);
  await next();
};

export const adminRoutes = new Hono<AppEnv>();

adminRoutes.use("*", enabled);

adminRoutes.post("/login", rateLimit("RL_ADMIN"), async (c) => {
  const secret = adminSecret(c.env) as string;
  const read = await readJson(c);
  if (!read.ok) return read.res;
  const parsed = parseAdminLogin(read.body);
  if (!parsed.ok) return invalid(c, parsed.path);
  if (!(await passwordMatches(parsed.value.password, secret))) return unauthorized(c, ADMIN_MESSAGES.wrongPassword);
  const body: AdminLoginResponse = await issueAdminToken(secret);
  return c.json(body, 200);
});

// ---------- rooms ----------

adminRoutes.get("/rooms/:code", requireAdmin, async (c) => {
  const code = parseRoomCode(c.req.param("code"));
  if (!code) return apiError(c, "not_found");
  const info = await roomStub(c.env, code).adminInfo();
  if (!info) return apiError(c, "not_found");
  return c.json(info, 200);
});

adminRoutes.post("/rooms/:code/close", requireAdmin, async (c) => {
  const code = parseRoomCode(c.req.param("code"));
  if (!code) return apiError(c, "not_found");
  const existed = await roomStub(c.env, code).adminClose();
  // The room reports its removal itself; removing here too also clears entries of rooms that are already gone.
  await hallStub(c.env).removeRoom(code);
  readMemos.rooms.clear();
  if (!existed) return apiError(c, "not_found");
  return c.body(null, 204);
});

adminRoutes.post("/rooms/:code/kick", requireAdmin, async (c) => {
  const code = parseRoomCode(c.req.param("code"));
  if (!code) return apiError(c, "not_found");
  const read = await readJson(c);
  if (!read.ok) return read.res;
  const parsed = parseAdminKick(read.body);
  if (!parsed.ok) return invalid(c, parsed.path);
  const res = await roomStub(c.env, code).adminKick(parsed.value.playerId);
  if (!res.ok) return fail(c, res);
  readMemos.rooms.clear();
  return c.body(null, 204);
});

// ---------- global terms ----------

adminRoutes.get("/terms", requireAdmin, async (c) => {
  const body: AdminTermsResponse = { terms: await hallStub(c.env).adminTerms() };
  return c.json(body, 200);
});

adminRoutes.post("/terms", requireAdmin, async (c) => {
  const read = await readJson(c);
  if (!read.ok) return read.res;
  const parsed = parseAdminTermCreate(read.body);
  if (!parsed.ok) return invalid(c, parsed.path);
  const res = await hallStub(c.env).adminCreateTerm(parsed.value);
  if (!res.ok) return fail(c, res);
  readMemos.config.clear();
  return c.json({ term: res.value }, 201);
});

adminRoutes.patch("/terms/:id", requireAdmin, async (c) => {
  const read = await readJson(c);
  if (!read.ok) return read.res;
  const parsed = parseAdminTermPatch(read.body);
  if (!parsed.ok) return invalid(c, parsed.path);
  const res = await hallStub(c.env).adminPatchTerm(c.req.param("id"), parsed.value);
  if (!res.ok) return fail(c, res);
  readMemos.config.clear();
  return c.json({ term: res.value }, 200);
});

adminRoutes.delete("/terms/:id", requireAdmin, async (c) => {
  const res = await hallStub(c.env).adminDeleteTerm(c.req.param("id"));
  if (!res.ok) return fail(c, res);
  readMemos.config.clear();
  return c.body(null, 204);
});

// ---------- defaults for new rooms ----------

adminRoutes.get("/settings", requireAdmin, async (c) => {
  return c.json(await hallStub(c.env).adminSettings(), 200);
});

adminRoutes.put("/settings", requireAdmin, async (c) => {
  const read = await readJson(c);
  if (!read.ok) return read.res;
  const parsed = parseGlobalDefaultsPatch(read.body);
  if (!parsed.ok) return apiError(c, "bad_request", settingsProblemMessage(parsed.path));
  const next = await hallStub(c.env).adminUpdateSettings(parsed.value);
  readMemos.config.clear();
  readMemos.leaderboard.clear(); // carries minPlayers
  return c.json(next, 200);
});

// ---------- leaderboard ----------

adminRoutes.post("/leaderboard/merge", requireAdmin, async (c) => {
  const read = await readJson(c);
  if (!read.ok) return read.res;
  const parsed = parseAdminMerge(read.body);
  if (!parsed.ok) return invalid(c, parsed.path);
  const res = await hallStub(c.env).adminMergeEntries(parsed.value.from, parsed.value.into);
  if (!res.ok) return fail(c, res);
  readMemos.leaderboard.clear();
  return c.json({ entry: res.value }, 200);
});

adminRoutes.post("/leaderboard/reset", requireAdmin, async (c) => {
  await hallStub(c.env).adminResetLeaderboard();
  readMemos.leaderboard.clear();
  return c.body(null, 204);
});

adminRoutes.delete("/leaderboard/:key", requireAdmin, async (c) => {
  const res = await hallStub(c.env).adminDeleteEntry(c.req.param("key"));
  if (!res.ok) return fail(c, res);
  readMemos.leaderboard.clear();
  return c.body(null, 204);
});
