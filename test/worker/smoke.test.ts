import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";

it("answers the health check", async () => {
  const res = await exports.default.fetch("https://example.com/api/health");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
});

it("reaches a room Durable Object via RPC without creating it", async () => {
  const stub = env.ROOMS.getByName("SMOKE001");
  expect(await stub.getInfo()).toBeNull();
});
