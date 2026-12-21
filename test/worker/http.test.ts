import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { ApiError, RoomInfoResponse } from "../../src/shared/api";
import { ACTIVE_DEFAULT_TERMS } from "../../src/shared/data/default-terms.de";
import { api, createBody, createRoom, join, randomIp } from "./helpers";

describe("POST /api/rooms", () => {
  it("creates a room and returns code, playerId, token and the normalised name", async () => {
    const res = await api("/api/rooms", {
      method: "POST",
      body: JSON.stringify(createBody({ host: { name: "  Proaktiver\u200B   Pinguin ", emoji: "🐧" } })),
    });
    expect(res.status).toBe(201);
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    const body = (await res.json()) as { code: string; playerId: string; token: string; name: string };
    expect(body.code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    expect(body.playerId).toMatch(/^p_[0-9a-z]{10}$/);
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.name).toBe("Proaktiver Pinguin");
  });

  it("stores only the token hash", async () => {
    const room = await createRoom();
    const stub = env.ROOMS.getByName(room.code);
    const hashes = await runInDurableObject(stub, (_i, state) =>
      state.storage.sql.exec<{ token_hash: string }>("SELECT token_hash FROM players").toArray(),
    );
    expect(hashes).toHaveLength(1);
    expect(hashes[0]?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashes[0]?.token_hash).not.toContain(room.token);
  });

  it("rejects invalid bodies with 400 and a German message", async () => {
    const bad = await api("/api/rooms", { method: "POST", body: JSON.stringify({ host: {} }) });
    expect(bad.status).toBe(400);
    const err = (await bad.json()) as ApiError;
    expect(err.error).toBe("bad_request");
    expect(err.message).toMatch(/Ungültige Anfrage/);

    const notJson = await api("/api/rooms", { method: "POST", body: "{nope" });
    expect(notJson.status).toBe(400);

    const badName = await api("/api/rooms", {
      method: "POST",
      body: JSON.stringify(createBody({ host: { name: "x" } })),
    });
    expect(badName.status).toBe(400);
    expect(((await badName.json()) as ApiError).error).toBe("name_invalid");
  });

  it("rejects a too small pool and duplicate custom terms", async () => {
    const allButTen = ACTIVE_DEFAULT_TERMS.slice(10).map((t) => t.id);
    const small = await api("/api/rooms", {
      method: "POST",
      body: JSON.stringify(createBody({ terms: { disabledDefaults: allButTen, custom: [] } })),
    });
    expect(small.status).toBe(400);
    const err = (await small.json()) as ApiError;
    expect(err.error).toBe("pool_too_small");
    expect(err.message).toContain("24");

    const dup = await api("/api/rooms", {
      method: "POST",
      body: JSON.stringify(createBody({ terms: { disabledDefaults: ["d001"], custom: ["synergie!"] } })),
    });
    expect(dup.status).toBe(400);
    const dupErr = (await dup.json()) as ApiError;
    expect(dupErr.error).toBe("terms_invalid");
    expect(dupErr.message).toContain("steht schon drin");
  });

  it("a 3×3 room works with 8 terms when the free centre is on", async () => {
    const keep = new Set(ACTIVE_DEFAULT_TERMS.slice(0, 8).map((t) => t.id));
    const disabled = ACTIVE_DEFAULT_TERMS.filter((t) => !keep.has(t.id)).map((t) => t.id);
    const ok = await api("/api/rooms", {
      method: "POST",
      body: JSON.stringify(
        createBody({ settings: { cardSize: 3, freeCenter: true }, terms: { disabledDefaults: disabled, custom: [] } }),
      ),
    });
    expect(ok.status).toBe(201);
    const noFree = await api("/api/rooms", {
      method: "POST",
      body: JSON.stringify(
        createBody({ settings: { cardSize: 3, freeCenter: false }, terms: { disabledDefaults: disabled, custom: [] } }),
      ),
    });
    expect(noFree.status).toBe(400);
  });

  it("is rate limited to 5 rooms per minute and IP", async () => {
    const ip = randomIp();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await api("/api/rooms", { method: "POST", body: JSON.stringify(createBody()), ip });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 5)).toEqual([201, 201, 201, 201, 201]);
    expect(statuses[5]).toBe(429);
  });
});

describe("GET /api/rooms/:code", () => {
  it("returns the preview, accepting lenient code input", async () => {
    const room = await createRoom({ settings: { title: "Weekly", cardSize: 4, freeCenter: false, maxPlayers: 12 } });
    const lenient = `${room.code.slice(0, 4).toLowerCase()}-${room.code.slice(4)}`;
    const res = await api(`/api/rooms/${lenient}`);
    expect(res.status).toBe(200);
    const info = (await res.json()) as RoomInfoResponse;
    expect(info).toEqual({
      code: room.code,
      title: "Weekly",
      phase: "lobby",
      playerCount: 1,
      maxPlayers: 12,
      cardSize: 4,
    });
  });

  it("returns 404 for unknown and malformed codes", async () => {
    expect((await api("/api/rooms/ZZZZZZZZ")).status).toBe(404);
    const res = await api("/api/rooms/O0I1");
    expect(res.status).toBe(404);
    expect(((await res.json()) as ApiError).error).toBe("not_found");
  });

  it("does not create storage when an unknown code is looked up", async () => {
    const code = "QQQQ2345";
    const lookup = await api(`/api/rooms/${code}`);
    expect(lookup.status).toBe(404);
    const join404 = await api(`/api/rooms/${code}/players`, { method: "POST", body: JSON.stringify({ name: "Eve" }) });
    expect(join404.status).toBe(404);
    const ws404 = await api(`/api/rooms/${code}/ws`, { headers: { Upgrade: "websocket" } });
    expect(ws404.status).toBe(404);

    // Note: in Miniflare listDurableObjectIds() also lists objects that were merely instantiated, so check the
    // storage itself: no tables, no KV keys, no alarm, and the same size as an object that never ran any SQL.
    const inspect = (name: string) =>
      runInDurableObject(env.ROOMS.getByName(name), async (_i, state) => ({
        tables: state.storage.sql.exec("SELECT name FROM sqlite_master").toArray(),
        keys: (await state.storage.list()).size,
        alarm: await state.storage.getAlarm(),
        size: state.storage.sql.databaseSize,
      }));
    const looked = await inspect(code);
    const baseline = await inspect("NEVERUSED");
    expect(looked).toEqual({ tables: [], keys: 0, alarm: null, size: baseline.size });
  });

  it("is rate limited to 100 lookups per minute and IP", async () => {
    const room = await createRoom();
    const ip = randomIp();
    let limited = 0;
    for (let i = 0; i < 101; i++) {
      const res = await api(`/api/rooms/${room.code}`, { ip });
      if (res.status === 429) limited++;
    }
    expect(limited).toBe(1);
  });
});

describe("POST /api/rooms/:code/players", () => {
  it("joins, auto-suffixes colliding names and picks the least used colour", async () => {
    const room = await createRoom({ host: { name: "Kevin", color: "c01" } });
    const a = await join(room.code, "kevin ");
    expect(a).toMatchObject({ name: "kevin 2", nameAdjusted: true });
    const b = await join(room.code, "K.evin");
    expect(b).toMatchObject({ name: "K.evin 3", nameAdjusted: true });
    const c = await join(room.code, "Mia");
    expect(c).toMatchObject({ name: "Mia", nameAdjusted: false });
    const colors = await runInDurableObject(env.ROOMS.getByName(room.code), (_i, state) =>
      state.storage.sql.exec<{ color: string }>("SELECT color FROM players ORDER BY joined_at, rowid").toArray(),
    );
    expect(colors.map((r) => r.color)).toEqual(["c01", "c02", "c03", "c04"]);
  });

  it("answers 409 room_full", async () => {
    const room = await createRoom({ settings: { cardSize: 5, freeCenter: true, maxPlayers: 2 } });
    await join(room.code, "Anna");
    const res = await api(`/api/rooms/${room.code}/players`, { method: "POST", body: JSON.stringify({ name: "Ben" }) });
    expect(res.status).toBe(409);
    expect(((await res.json()) as ApiError).error).toBe("room_full");
  });

  it("validates names and emoji", async () => {
    const room = await createRoom();
    const zalgo = await api(`/api/rooms/${room.code}/players`, {
      method: "POST",
      body: JSON.stringify({ name: "K\u0336\u0337\u0338evin" }),
    });
    expect(zalgo.status).toBe(400);
    expect(((await zalgo.json()) as ApiError).error).toBe("name_invalid");
    const emoji = await api(`/api/rooms/${room.code}/players`, {
      method: "POST",
      body: JSON.stringify({ name: "Anna", emoji: "💩" }),
    });
    expect(emoji.status).toBe(400);
  });
});

describe("misc", () => {
  it("returns JSON 404 for unknown API routes", async () => {
    const res = await api("/api/nope");
    expect(res.status).toBe(404);
    expect(((await res.json()) as ApiError).error).toBe("not_found");
  });

  it("rejects WebSocket upgrades from foreign origins and non-upgrade requests", async () => {
    const room = await createRoom();
    const foreign = await api(`/api/rooms/${room.code}/ws`, {
      headers: { Upgrade: "websocket", Origin: "https://evil.example" },
    });
    expect(foreign.status).toBe(403);
    const plain = await api(`/api/rooms/${room.code}/ws`);
    expect(plain.status).toBe(426);
  });

  it("rejects oversized bodies", async () => {
    const res = await api("/api/rooms", { method: "POST", body: "x".repeat(40_000) });
    expect(res.status).toBe(413);
  });
});
