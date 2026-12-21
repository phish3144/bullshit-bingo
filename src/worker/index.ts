// Worker entry: thin HTTP layer (Hono). Rate limits, origin check, validation, then RPC / fetch to the room DO.
// See docs/PLAN.md §5.2 and src/shared/api.ts for the contract.
import { type Context, Hono } from "hono";
import type { CreateRoomResponse } from "../shared/api";
import { parseCreateRoomRequest, parseJoinRequest } from "../shared/protocol.schema";
import { generateRoomCode, parseRoomCode } from "../shared/roomcode";
import { HTTP_STATUS } from "./errors";
import { isOriginAllowed } from "./http/origin";
import { rateLimit } from "./http/ratelimit";
import { apiError } from "./http/respond";
import { roomStub } from "./rooms";

export { RoomDO } from "./room-do";

/** Max accepted JSON body for POST requests (100 custom terms à 48 chars fit easily). */
const MAX_BODY_BYTES = 32 * 1024;
const CREATE_ATTEMPTS = 5;

type Env_ = { Bindings: Env };
const app = new Hono<Env_>();

// Security headers on every API response (set before the handler so c.json() picks them up).
app.use("/api/*", async (c, next) => {
  c.header("Referrer-Policy", "no-referrer");
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  await next();
});

app.get("/api/health", (c) => c.json({ ok: true }));

async function readJson(c: Context<Env_>): Promise<{ ok: true; body: unknown } | { ok: false; res: Response }> {
  const length = Number(c.req.header("Content-Length") ?? "0");
  if (length > MAX_BODY_BYTES) return { ok: false, res: apiError(c, "too_large", "Die Anfrage ist zu groß.") };
  const text = await c.req.text();
  if (text.length > MAX_BODY_BYTES) return { ok: false, res: apiError(c, "too_large", "Die Anfrage ist zu groß.") };
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false, res: apiError(c, "bad_request", "Ungültiges JSON.") };
  }
}

function invalid(c: Context<Env_>, path: string): Response {
  return apiError(c, "bad_request", path ? `Ungültige Anfrage (${path}).` : "Ungültige Anfrage.");
}

app.post("/api/rooms", rateLimit("RL_CREATE"), async (c) => {
  const read = await readJson(c);
  if (!read.ok) return read.res;
  const parsed = parseCreateRoomRequest(read.body);
  if (!parsed.ok) return invalid(c, parsed.path);
  for (let attempt = 0; attempt < CREATE_ATTEMPTS; attempt++) {
    const code = generateRoomCode();
    const res = await roomStub(c.env, code).createRoom({ ...parsed.value, code });
    if (res.ok) {
      const body: CreateRoomResponse = { code, ...res.value };
      return c.json(body, 201);
    }
    if (res.error !== "conflict") return apiError(c, res.error, res.message);
  }
  return apiError(c, "internal", "Gerade ist kein Raum-Code frei. Bitte nochmal versuchen.", 503);
});

app.get("/api/rooms/:code", rateLimit("RL_JOIN"), async (c) => {
  const code = parseRoomCode(c.req.param("code"));
  if (!code) return apiError(c, "not_found");
  const info = await roomStub(c.env, code).getInfo();
  if (!info) return apiError(c, "not_found");
  return c.json(info, 200);
});

app.post("/api/rooms/:code/players", rateLimit("RL_JOIN"), async (c) => {
  const code = parseRoomCode(c.req.param("code"));
  if (!code) return apiError(c, "not_found");
  const read = await readJson(c);
  if (!read.ok) return read.res;
  const parsed = parseJoinRequest(read.body);
  if (!parsed.ok) return invalid(c, parsed.path);
  const res = await roomStub(c.env, code).addPlayer(parsed.value);
  if (!res.ok) return apiError(c, res.error === "conflict" ? "internal" : res.error, res.message);
  return c.json(res.value, 201);
});

app.get("/api/rooms/:code/ws", rateLimit("RL_WS"), async (c) => {
  if (!isOriginAllowed(c.req.raw, (c.env as { ALLOWED_ORIGINS?: string }).ALLOWED_ORIGINS)) {
    return apiError(c, "forbidden", "Herkunft nicht erlaubt.");
  }
  const code = parseRoomCode(c.req.param("code"));
  if (!code) return apiError(c, "not_found");
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    return apiError(c, "bad_request", "WebSocket-Upgrade erwartet.", 426);
  }
  const res = await roomStub(c.env, code).fetch(c.req.raw);
  if (res.status === 101) return res;
  // Re-wrap DO error responses so they carry the API headers.
  const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  const errorCode = body?.error === "not_found" ? "not_found" : "bad_request";
  return apiError(
    c,
    errorCode,
    body?.message,
    res.status === 404 ? 404 : res.status === 426 ? 426 : HTTP_STATUS[errorCode],
  );
});

app.notFound((c) => apiError(c, "not_found", "Nicht gefunden."));

app.onError((err, c) => {
  console.error("unhandled", err);
  return apiError(c, "internal");
});

export default app;
