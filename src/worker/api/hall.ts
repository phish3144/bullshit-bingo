// Public hall reads: GET /api/config, /api/rooms (directory), /api/leaderboard. See src/shared/api.ts.
// The home page polls /api/rooms every 5 s and many colleagues share one office IP: separate generous rate limit
// (RL_READ) plus a short per-isolate memo (MEMO_TTL_MS) in front of the singleton hall.
import { Hono } from "hono";
import type { ConfigResponse, LeaderboardResponse, RoomListResponse } from "../../shared/api";
import { MEMO_TTL_MS, Memo, memoOverride } from "../http/memo";
import { rateLimit } from "../http/ratelimit";
import { hallStub } from "../stubs";

type AppEnv = { Bindings: Env };

export const readMemos = {
  config: new Memo<ConfigResponse>(MEMO_TTL_MS.config),
  rooms: new Memo<RoomListResponse>(MEMO_TTL_MS.rooms),
  leaderboard: new Memo<LeaderboardResponse>(MEMO_TTL_MS.leaderboard),
};

export const hallRoutes = new Hono<AppEnv>();

hallRoutes.get("/config", rateLimit("RL_READ"), async (c) => {
  const body = await readMemos.config.get(() => hallStub(c.env).config(), Date.now(), memoOverride(c.env));
  return c.json(body, 200);
});

hallRoutes.get("/rooms", rateLimit("RL_READ"), async (c) => {
  const body = await readMemos.rooms.get(() => hallStub(c.env).listRooms(), Date.now(), memoOverride(c.env));
  return c.json(body, 200);
});

hallRoutes.get("/leaderboard", rateLimit("RL_READ"), async (c) => {
  const body = await readMemos.leaderboard.get(() => hallStub(c.env).leaderboard(), Date.now(), memoOverride(c.env));
  return c.json(body, 200);
});
