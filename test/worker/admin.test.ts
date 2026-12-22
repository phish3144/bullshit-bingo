// Admin API: auth (503/401/429), global terms, defaults for new rooms, leaderboard maintenance, room moderation.
// Tests in this file share one hall and run in order; each test restores what it changes.
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, describe, expect, it } from "vitest";
import {
  type AdminLoginResponse,
  type AdminRoomResponse,
  type AdminTermsResponse,
  type ApiError,
  type ConfigResponse,
  GLOBAL_DEFAULTS_INITIAL,
  type GlobalDefaults,
  type GlobalTerm,
  type LeaderboardEntry,
  type RoomInfoResponse,
} from "../../src/shared/api";
import { ACTIVE_DEFAULT_TERMS } from "../../src/shared/data/default-terms.de";
import { CLOSE_CODES } from "../../src/shared/protocol";
import { MAX_GLOBAL_ACTIVE_TERMS } from "../../src/shared/terms";
import {
  ADMIN_TOKEN_TTL_MS,
  adminSecret,
  checkAdminToken,
  issueAdminToken,
  passwordMatches,
} from "../../src/worker/admin/auth";
import { BUILTIN_NOT_DELETABLE, TOO_MANY_ACTIVE } from "../../src/worker/hall/hall";
import app from "../../src/worker/index";
import {
  ADMIN_PASSWORD,
  adminApi,
  api,
  connect,
  createRoom,
  hall,
  join,
  leaderboard,
  listedRooms,
  randomIp,
  uniqueName,
  waitForListing,
} from "./helpers";

const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body) });
const errorOf = async (res: Response) => (await res.json()) as ApiError;

async function terms(): Promise<GlobalTerm[]> {
  const res = await adminApi("/terms");
  expect(res.status).toBe(200);
  return ((await res.json()) as AdminTermsResponse).terms;
}

async function putSettings(patch: Partial<GlobalDefaults>): Promise<Response> {
  return adminApi("/settings", { method: "PUT", ...json(patch) });
}

/** Term ids the host sees in a room (welcome.terms of the host). */
async function roomTermIds(code: string, token: string): Promise<string[]> {
  const { sock, welcome } = await connect(code, token);
  sock.close();
  return (welcome.terms ?? []).map((t) => t.id);
}

afterAll(async () => {
  await putSettings(GLOBAL_DEFAULTS_INITIAL);
});

describe("auth module", () => {
  it("treats a missing or empty secret as disabled", () => {
    expect(adminSecret({})).toBeNull();
    expect(adminSecret({ ADMIN_PASSWORD: "" })).toBeNull();
    expect(adminSecret({ ADMIN_PASSWORD: "x" })).toBe("x");
    expect(adminSecret(env)).toBe(ADMIN_PASSWORD);
  });

  it("compares passwords in constant time", async () => {
    expect(await passwordMatches("geheim", "geheim")).toBe(true);
    expect(await passwordMatches("geheim ", "geheim")).toBe(false);
    expect(await passwordMatches("", "geheim")).toBe(false);
    expect(await passwordMatches("a".repeat(200), "geheim")).toBe(false);
  });

  it("issues tokens that expire after 12 h and die with a password change", async () => {
    const now = Date.now();
    const { token, expiresAt } = await issueAdminToken("pw", now);
    expect(expiresAt).toBe(now + ADMIN_TOKEN_TTL_MS);
    expect(token).toMatch(/^v1\.\d+\.[A-Za-z0-9_-]{43}$/);
    expect(await checkAdminToken(token, "pw", now)).toBe("ok");
    expect(await checkAdminToken(token, "pw", expiresAt - 1)).toBe("ok");
    expect(await checkAdminToken(token, "pw", expiresAt)).toBe("expired");
    expect(await checkAdminToken(token, "other", now)).toBe("invalid");
    const [v, exp, sig] = token.split(".");
    expect(await checkAdminToken(`${v}.${Number(exp) + 1}.${sig}`, "pw", now)).toBe("invalid");
    expect(await checkAdminToken(`${v}.${exp}.${sig?.slice(0, -2)}AA`, "pw", now)).toBe("invalid");
    expect(await checkAdminToken("v1.1.x", "pw", now)).toBe("invalid");
    expect(await checkAdminToken("garbage", "pw", now)).toBe("invalid");
  });
});

describe("admin auth over HTTP", () => {
  it("answers 503 admin_disabled on every admin route without the secret", async () => {
    const noSecret = { ...env, ADMIN_PASSWORD: "" } as Env;
    const login = await app.fetch(
      new Request("https://bingo.test/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": randomIp() },
        body: JSON.stringify({ password: "" }),
      }),
      noSecret,
    );
    expect(login.status).toBe(503);
    expect(await errorOf(login)).toEqual({
      error: "admin_disabled",
      message: "Der Admin-Bereich ist noch nicht eingerichtet.",
    });
    const terms = await app.fetch(new Request("https://bingo.test/api/admin/terms"), noSecret);
    expect(terms.status).toBe(503);
    const { ADMIN_PASSWORD: _, ...withoutKey } = env as Env & { ADMIN_PASSWORD?: string };
    const unset = await app.fetch(new Request("https://bingo.test/api/admin/settings"), withoutKey as Env);
    expect(unset.status).toBe(503);
  });

  it("logs in with the right password only (401 otherwise)", async () => {
    const ok = await api("/api/admin/login", { method: "POST", ...json({ password: ADMIN_PASSWORD }) });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as AdminLoginResponse;
    expect(body.expiresAt).toBeGreaterThan(Date.now() + ADMIN_TOKEN_TTL_MS - 60_000);
    expect(await checkAdminToken(body.token, ADMIN_PASSWORD)).toBe("ok");

    const wrong = await api("/api/admin/login", { method: "POST", ...json({ password: "falsch" }) });
    expect(wrong.status).toBe(401);
    expect(await errorOf(wrong)).toEqual({ error: "not_authenticated", message: "Falsches Passwort." });
    const bad = await api("/api/admin/login", { method: "POST", ...json({ pw: 1 }) });
    expect(bad.status).toBe(400);
  });

  it("rejects missing, tampered and expired tokens with 401", async () => {
    const missing = await api("/api/admin/terms");
    expect(missing.status).toBe(401);
    expect(missing.headers.get("WWW-Authenticate")).toMatch(/^Bearer/);
    expect((await errorOf(missing)).message).toBe("Bitte als Admin anmelden.");

    const { token } = await issueAdminToken(ADMIN_PASSWORD);
    const tampered = await api("/api/admin/terms", { headers: { Authorization: `Bearer ${token.slice(0, -1)}x` } });
    expect(tampered.status).toBe(401);
    const foreign = await issueAdminToken("anderes-passwort");
    expect((await api("/api/admin/terms", { headers: { Authorization: `Bearer ${foreign.token}` } })).status).toBe(401);

    const old = await issueAdminToken(ADMIN_PASSWORD, Date.now() - ADMIN_TOKEN_TTL_MS - 1000);
    const expired = await api("/api/admin/terms", { headers: { Authorization: `Bearer ${old.token}` } });
    expect(expired.status).toBe(401);
    expect(await errorOf(expired)).toEqual({
      error: "not_authenticated",
      message: "Die Admin-Anmeldung ist abgelaufen. Bitte neu anmelden.",
    });

    const valid = await api("/api/admin/terms", { headers: { Authorization: `bearer ${token}` } });
    expect(valid.status).toBe(200);
  });

  it("limits login attempts to 5 per minute and IP", async () => {
    const ip = randomIp();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await api("/api/admin/login", { method: "POST", ...json({ password: `try${i}` }), ip });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    const right = await api("/api/admin/login", { method: "POST", ...json({ password: ADMIN_PASSWORD }), ip });
    expect(right.status).toBe(429);
    const elsewhere = await api("/api/admin/login", { method: "POST", ...json({ password: ADMIN_PASSWORD }) });
    expect(elsewhere.status).toBe(200);
  });
});

describe("global terms", () => {
  it("lists all built-ins as source default", async () => {
    const all = await terms();
    expect(all).toHaveLength(ACTIVE_DEFAULT_TERMS.length);
    expect(all.every((t) => t.source === "default" && t.enabled)).toBe(true);
  });

  it("adds, edits, disables and deletes terms; new rooms use the new list, existing rooms keep theirs", async () => {
    const before = await createRoom();

    const created = await adminApi("/terms", { method: "POST", ...json({ text: "  Agentic AI  ", category: "buzz" }) });
    expect(created.status).toBe(201);
    const term = ((await created.json()) as { term: GlobalTerm }).term;
    expect(term).toMatchObject({ text: "Agentic AI", category: "buzz", source: "admin", enabled: true });
    expect(term.id).toMatch(/^a_[0-9a-z]{8}$/);

    const disable = await adminApi("/terms/d001", { method: "PATCH", ...json({ enabled: false }) });
    expect(disable.status).toBe(200);
    expect(((await disable.json()) as { term: GlobalTerm }).term).toMatchObject({ id: "d001", enabled: false });
    const edit = await adminApi("/terms/d002", {
      method: "PATCH",
      ...json({ text: "Paradigmen-Shift", category: "corp" }),
    });
    expect(((await edit.json()) as { term: GlobalTerm }).term).toMatchObject({
      id: "d002",
      text: "Paradigmen-Shift",
      category: "corp",
      source: "default",
    });

    const config = (await (await api("/api/config")).json()) as ConfigResponse;
    const ids = config.terms.map((t) => t.id);
    expect(ids).toContain(term.id);
    expect(ids).not.toContain("d001");
    expect(config.terms.find((t) => t.id === "d002")).toEqual({
      id: "d002",
      text: "Paradigmen-Shift",
      category: "corp",
    });

    const after = await createRoom({ terms: { disabledDefaults: [term.id, "a_deleted0"], custom: [] } });
    const newIds = await roomTermIds(after.code, after.token);
    expect(newIds).toContain(term.id); // stored, but deselected by the host
    expect(newIds).not.toContain("d001");
    const oldIds = await roomTermIds(before.code, before.token);
    expect(oldIds).toContain("d001");
    expect(oldIds).not.toContain(term.id);

    // a custom term that equals a globally disabled term is fine; one that equals an enabled term is not
    expect((await api("/api/rooms", { method: "POST", ...json(roomBody(["synergie"])) })).status).toBe(201);
    const dup = await api("/api/rooms", { method: "POST", ...json(roomBody(["agentic ai!"])) });
    expect((await errorOf(dup)).error).toBe("terms_invalid");

    const delBuiltin = await adminApi("/terms/d002", { method: "DELETE" });
    expect(delBuiltin.status).toBe(400);
    expect(await errorOf(delBuiltin)).toEqual({ error: "bad_request", message: BUILTIN_NOT_DELETABLE });
    expect((await adminApi(`/terms/${term.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await adminApi(`/terms/${term.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await terms()).some((t) => t.id === term.id)).toBe(false);

    // restore
    await adminApi("/terms/d001", { method: "PATCH", ...json({ enabled: true }) });
    await adminApi("/terms/d002", { method: "PATCH", ...json({ text: "Paradigmenwechsel", category: "buzz" }) });
  });

  it("rejects invalid texts, duplicates (incl. disabled terms), bad categories and unknown ids", async () => {
    const tooShort = await adminApi("/terms", { method: "POST", ...json({ text: "x", category: "buzz" }) });
    expect(tooShort.status).toBe(400);
    expect(await errorOf(tooShort)).toMatchObject({
      error: "terms_invalid",
      message: expect.stringContaining("zu kurz"),
    });

    const dup = await adminApi("/terms", { method: "POST", ...json({ text: "SYNERGIE", category: "time" }) });
    expect(await errorOf(dup)).toEqual({ error: "terms_invalid", message: "„Synergie“ steht schon drin." });
    await adminApi("/terms/d003", { method: "PATCH", ...json({ enabled: false }) });
    const dupDisabled = await adminApi("/terms", {
      method: "POST",
      ...json({ text: "low-hanging fruits", category: "buzz" }),
    });
    expect(dupDisabled.status).toBe(400);
    const renameDup = await adminApi("/terms/d004", { method: "PATCH", ...json({ text: "Low Hanging Fruits" }) });
    expect(renameDup.status).toBe(400);
    await adminApi("/terms/d003", { method: "PATCH", ...json({ enabled: true }) });
    const sameText = await adminApi("/terms/d004", { method: "PATCH", ...json({ text: "win-win-Situation" }) });
    expect(sameText.status).toBe(200); // own key is no duplicate
    await adminApi("/terms/d004", { method: "PATCH", ...json({ text: "Win-win-Situation" }) });

    expect((await adminApi("/terms", { method: "POST", ...json({ text: "Neu", category: "nope" }) })).status).toBe(400);
    const unknown = await adminApi("/terms/d999", { method: "PATCH", ...json({ enabled: false }) });
    expect(unknown.status).toBe(404);
    expect((await errorOf(unknown)).message).toBe("Diesen Begriff gibt es nicht (mehr).");
  });

  it(`allows at most ${MAX_GLOBAL_ACTIVE_TERMS} enabled terms`, async () => {
    const free = MAX_GLOBAL_ACTIVE_TERMS - ACTIVE_DEFAULT_TERMS.length;
    const added: string[] = [];
    for (let i = 0; i < free; i++) {
      const res = await adminApi("/terms", {
        method: "POST",
        ...json({ text: `Zusatzbegriff ${i}`, category: "time" }),
      });
      expect(res.status).toBe(201);
      added.push(((await res.json()) as { term: GlobalTerm }).term.id);
    }
    const over = await adminApi("/terms", { method: "POST", ...json({ text: "Einer zu viel", category: "time" }) });
    expect(over.status).toBe(400);
    expect(await errorOf(over)).toEqual({ error: "terms_invalid", message: TOO_MANY_ACTIVE });

    // a full list still fits into a room together with 100 own terms (MAX_POOL_TERMS = 250)
    const custom = Array.from({ length: 100 }, (_, i) => `Eigener Begriff ${i}`);
    expect((await api("/api/rooms", { method: "POST", ...json(roomBody(custom)) })).status).toBe(201);

    await adminApi(`/terms/${added[0]}`, { method: "PATCH", ...json({ enabled: false }) });
    expect(
      (await adminApi("/terms", { method: "POST", ...json({ text: "Jetzt passt es", category: "time" }) })).status,
    ).toBe(201);
    const reEnable = await adminApi(`/terms/${added[0]}`, { method: "PATCH", ...json({ enabled: true }) });
    expect(reEnable.status).toBe(400);

    for (const t of await terms()) if (t.source === "admin") await adminApi(`/terms/${t.id}`, { method: "DELETE" });
    expect(await terms()).toHaveLength(ACTIVE_DEFAULT_TERMS.length);
  }, 30_000);
});

function roomBody(custom: string[]) {
  return {
    host: { name: "Hanna Host" },
    settings: { cardSize: 5, freeCenter: true },
    terms: { disabledDefaults: [], custom },
  };
}

describe("defaults for new rooms", () => {
  it("validates bounds", async () => {
    const cases: Partial<Record<keyof GlobalDefaults, unknown>>[] = [
      { cardSize: 6 },
      { freeCenter: "ja" },
      { maxPlayers: 1 },
      { maxPlayers: 101 },
      { maxPlayers: 10.5 },
      { roomTtlHours: 0 },
      { roomTtlHours: 169 },
      { minPlayersForLeaderboard: 0 },
      { minPlayersForLeaderboard: 11 },
    ];
    for (const c of cases) {
      const res = await putSettings(c as Partial<GlobalDefaults>);
      expect(res.status, JSON.stringify(c)).toBe(400);
    }
    const msg = await errorOf(await putSettings({ maxPlayers: 101 }));
    expect(msg).toEqual({ error: "bad_request", message: "Max. Spieler muss eine ganze Zahl von 2 bis 100 sein." });
    const current = (await (await adminApi("/settings")).json()) as GlobalDefaults;
    expect(current).toEqual(GLOBAL_DEFAULTS_INITIAL);
  });

  it("applies TTL and max players to new rooms only; config shows the new defaults", async () => {
    const old = await createRoom({ settings: { cardSize: 5, freeCenter: true } });
    const res = await putSettings({
      roomTtlHours: 1,
      maxPlayers: 7,
      cardSize: 4,
      freeCenter: false,
      minPlayersForLeaderboard: 3,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      cardSize: 4,
      freeCenter: false,
      maxPlayers: 7,
      roomTtlHours: 1,
      minPlayersForLeaderboard: 3,
    });
    const config = (await (await api("/api/config")).json()) as ConfigResponse;
    expect(config.defaults).toMatchObject({ cardSize: 4, maxPlayers: 7, roomTtlHours: 1 });
    expect((await leaderboard()).minPlayers).toBe(3);

    const room = await createRoom({ settings: { cardSize: 5, freeCenter: true } }); // no maxPlayers → default
    const info = (await (await api(`/api/rooms/${room.code}`)).json()) as RoomInfoResponse;
    expect(info.maxPlayers).toBe(7);
    const explicit = await createRoom({ settings: { cardSize: 5, freeCenter: true, maxPlayers: 30 } });
    expect(((await (await api(`/api/rooms/${explicit.code}`)).json()) as RoomInfoResponse).maxPlayers).toBe(30);
    expect(((await (await api(`/api/rooms/${old.code}`)).json()) as RoomInfoResponse).maxPlayers).toBe(50);

    const alarm = await runInDurableObject(env.ROOMS.getByName(room.code), (_i, state) => state.storage.getAlarm());
    expect(alarm as number).toBeLessThanOrEqual(Date.now() + 3600_000);
    const oldAlarm = await runInDurableObject(env.ROOMS.getByName(old.code), (_i, state) => state.storage.getAlarm());
    expect(oldAlarm as number).toBeGreaterThan(Date.now() + 23 * 3600_000);

    // 61 minutes without activity: the new room expires, the old one (24 h) does not
    for (const code of [room.code, old.code]) {
      await runInDurableObject(env.ROOMS.getByName(code), (_i, state) => {
        const row = state.storage.sql.exec<{ value: string }>("SELECT value FROM meta WHERE key = 'room'").one();
        const rec = { ...JSON.parse(row.value), lastActivityAt: Date.now() - 61 * 60_000 };
        state.storage.sql.exec("UPDATE meta SET value = ? WHERE key = 'room'", JSON.stringify(rec));
      });
      await runDurableObjectAlarm(env.ROOMS.getByName(code));
    }
    expect((await api(`/api/rooms/${room.code}`)).status).toBe(404);
    expect((await api(`/api/rooms/${old.code}`)).status).toBe(200);
    await waitForListing(room.code, (l) => l === undefined);

    expect((await putSettings(GLOBAL_DEFAULTS_INITIAL)).status).toBe(200);
  });
});

describe("leaderboard maintenance", () => {
  async function seed(name: string, place: number, times = 1): Promise<LeaderboardEntry> {
    for (let i = 0; i < times; i++) {
      await hall().reportBingo({
        roomCode: `ADM${crypto.randomUUID().slice(0, 5)}`,
        roundNo: 1,
        playerId: "p_x",
        name,
        place,
        playersInRound: 5,
      });
    }
    const entry = (await leaderboard()).entries.find((e) => e.name === name);
    if (!entry) throw new Error("seed failed");
    return entry;
  }

  it("merges two entries", async () => {
    const a = await seed(uniqueName("Kevin"), 1, 2);
    const b = await seed(uniqueName("Kev"), 2);
    const res = await adminApi("/leaderboard/merge", { method: "POST", ...json({ from: a.key, into: b.key }) });
    expect(res.status).toBe(200);
    const merged = ((await res.json()) as { entry: LeaderboardEntry }).entry;
    expect(merged).toMatchObject({ key: b.key, name: b.name, points: 8, wins: 2, seconds: 1, bingos: 3 });
    expect(merged.lastAt).toBe(Math.max(a.lastAt, b.lastAt));
    const lb = await leaderboard();
    expect(lb.entries.some((e) => e.key === a.key)).toBe(false);

    const self = await adminApi("/leaderboard/merge", { method: "POST", ...json({ from: b.key, into: b.key }) });
    expect(self.status).toBe(400);
    const gone = await adminApi("/leaderboard/merge", { method: "POST", ...json({ from: a.key, into: b.key }) });
    expect(gone.status).toBe(404);
  });

  it("deletes one entry (keys with umlauts in the path) and resets all", async () => {
    const umlaut = await seed(uniqueName("Jürgen Müßig"), 3);
    expect(umlaut.key).toMatch(/^jürgenmüssig/);
    const other = await seed(uniqueName("Bleibt"), 1);
    const del = await adminApi(`/leaderboard/${encodeURIComponent(umlaut.key)}`, { method: "DELETE" });
    expect(del.status).toBe(204);
    let lb = await leaderboard();
    expect(lb.entries.some((e) => e.key === umlaut.key)).toBe(false);
    expect(lb.entries.some((e) => e.key === other.key)).toBe(true);
    expect((await adminApi(`/leaderboard/${encodeURIComponent(umlaut.key)}`, { method: "DELETE" })).status).toBe(404);

    expect((await adminApi("/leaderboard/reset", { method: "POST" })).status).toBe(204);
    lb = await leaderboard();
    expect(lb.entries).toEqual([]);
  });
});

describe("room moderation", () => {
  it("shows a room with its players", async () => {
    const room = await createRoom({
      host: { name: "Hanna Host" },
      settings: { title: "Daily", cardSize: 5, freeCenter: true },
    });
    const anna = await join(room.code, "Anna");
    await connect(room.code, anna.token);
    const res = await adminApi(`/rooms/${room.code.toLowerCase()}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as AdminRoomResponse;
    expect(body.room).toMatchObject({ code: room.code, title: "Daily", hostName: "Hanna Host", playerCount: 2 });
    expect(body.room).not.toHaveProperty("ttlMs");
    expect(body.players).toEqual([
      { id: room.playerId, name: "Hanna Host", isHost: true, online: false },
      { id: anna.playerId, name: "Anna", isHost: false, online: true },
    ]);
    expect((await adminApi("/rooms/ZZZZZZZZ")).status).toBe(404);
  });

  it("kicks a player like the host would (4003, feed, host succession)", async () => {
    const room = await createRoom();
    const anna = await join(room.code, "Anna");
    const ben = await join(room.code, "Ben");
    const host = await connect(room.code, room.token);
    const a = await connect(room.code, anna.token);
    const b = await connect(room.code, ben.token);

    const kick = await adminApi(`/rooms/${room.code}/kick`, { method: "POST", ...json({ playerId: anna.playerId }) });
    expect(kick.status).toBe(204);
    expect((await a.sock.closed()).code).toBe(CLOSE_CODES.KICKED);
    const left = await host.sock.next("playerLeft", (m) => m.playerId === anna.playerId);
    expect(left.ev).toMatchObject({ type: "left", name: "Anna", reason: "kicked" });
    await waitForListing(room.code, (l) => l?.playerCount === 2);

    const again = await adminApi(`/rooms/${room.code}/kick`, { method: "POST", ...json({ playerId: anna.playerId }) });
    expect(again.status).toBe(400);
    expect((await errorOf(again)).message).toBe("Diese Person ist nicht (mehr) im Raum.");

    // kicking the host hands the role over
    expect(
      (await adminApi(`/rooms/${room.code}/kick`, { method: "POST", ...json({ playerId: room.playerId }) })).status,
    ).toBe(204);
    expect((await host.sock.closed()).code).toBe(CLOSE_CODES.KICKED);
    const r = await b.sock.next("room", (m) => m.room.hostId === ben.playerId);
    expect(r.ev).toMatchObject({ type: "hostChanged", to: ben.playerId, reason: "auto" });
    await waitForListing(room.code, (l) => l?.hostName === "Ben");

    expect(
      (await adminApi("/rooms/ZZZZZZZZ/kick", { method: "POST", ...json({ playerId: ben.playerId }) })).status,
    ).toBe(404);
    expect((await adminApi(`/rooms/${room.code}/kick`, { method: "POST", ...json({}) })).status).toBe(400);
  });

  it("closes a room (4004, deleted, gone from the directory)", async () => {
    const room = await createRoom();
    const host = await connect(room.code, room.token);
    await waitForListing(room.code, (l) => l !== undefined);
    const res = await adminApi(`/rooms/${room.code}/close`, { method: "POST" });
    expect(res.status).toBe(204);
    expect((await host.sock.closed()).code).toBe(CLOSE_CODES.ROOM_GONE);
    expect((await api(`/api/rooms/${room.code}`)).status).toBe(404);
    expect((await listedRooms()).some((l) => l.code === room.code)).toBe(false); // removed before the response
    expect((await adminApi(`/rooms/${room.code}/close`, { method: "POST" })).status).toBe(404);
  });

  it("removes a stale directory entry even if the room is already gone", async () => {
    const now = Date.now();
    await hall().upsertRoom({
      code: "GHST2345",
      title: null,
      hostName: "Geist",
      phase: "lobby",
      round: 0,
      playerCount: 1,
      maxPlayers: 50,
      cardSize: 5,
      createdAt: now,
      updatedAt: now,
      ttlMs: 3600_000,
    });
    await waitForListing("GHST2345", (l) => l !== undefined);
    expect((await adminApi("/rooms/GHST2345/close", { method: "POST" })).status).toBe(404);
    expect((await listedRooms()).some((l) => l.code === "GHST2345")).toBe(false);
  });
});
