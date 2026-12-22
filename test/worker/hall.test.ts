// Hall: room directory and leaderboard through real room flows, config endpoint, direct hall RPCs.
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { type ConfigResponse, GLOBAL_DEFAULTS_INITIAL } from "../../src/shared/api";
import { ACTIVE_DEFAULT_TERMS, TERM_CATEGORIES } from "../../src/shared/data/default-terms.de";
import type { CardView } from "../../src/shared/model";
import { CLOSE_CODES, type ServerMessage } from "../../src/shared/protocol";
import { DIRECTORY_GRACE_MS, pointsFor } from "../../src/worker/hall/hall";
import type { BingoReport, ListingReport } from "../../src/worker/hall/types";
import type { HallDO } from "../../src/worker/hall-do";
import {
  api,
  cid,
  connect,
  createRoom,
  hall,
  join,
  leaderboard,
  listedRooms,
  type TestSocket,
  uniqueName,
  waitFor,
  waitForListing,
} from "./helpers";

const roomStub = (code: string) => env.ROOMS.getByName(code);

/** Term cells of row `r`. */
const rowCells = (card: CardView, size: number, r: number): number[] =>
  Array.from({ length: size }, (_, k) => r * size + k).filter((i) => card.cells[i] !== null);

const cardOf = (sock: TestSocket): CardView =>
  (sock.log.find((m) => m !== "pong" && m.t === "roundStarted") as Extract<ServerMessage, { t: "roundStarted" }>)
    .card as CardView;

function bingo(overrides: Partial<BingoReport> = {}): BingoReport {
  return {
    roomCode: `T${crypto.randomUUID().slice(0, 7)}`,
    roundNo: 1,
    playerId: `p_${crypto.randomUUID().slice(0, 10)}`,
    name: uniqueName("Rpc"),
    place: 1,
    playersInRound: 4,
    ...overrides,
  };
}

describe("GET /api/config", () => {
  it("returns the enabled built-in terms, categories and the initial defaults", async () => {
    const res = await api("/api/config");
    expect(res.status).toBe(200);
    const body = (await res.json()) as ConfigResponse;
    // display order: grouped by category (TERM_CATEGORIES order), list order within a category
    const order = TERM_CATEGORIES.map((c) => c.id);
    const expected = [...ACTIVE_DEFAULT_TERMS]
      .sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category))
      .map(({ id, text, category }) => ({ id, text, category }));
    expect(body.terms).toEqual(expected);
    expect(body.categories).toEqual(TERM_CATEGORIES);
    expect(body.defaults).toEqual(GLOBAL_DEFAULTS_INITIAL);
  });
});

describe("room directory", () => {
  it("follows create → join → round start → rename/settings → close", async () => {
    const room = await createRoom({
      host: { name: "Hanna Host" },
      settings: { title: "Weekly", cardSize: 4, freeCenter: false, maxPlayers: 12 },
    });
    const created = await waitForListing(room.code, (l) => l !== undefined);
    expect(created).toMatchObject({
      code: room.code,
      title: "Weekly",
      hostName: "Hanna Host",
      phase: "lobby",
      round: 0,
      playerCount: 1,
      maxPlayers: 12,
      cardSize: 4,
    });
    expect(created?.createdAt).toBeLessThanOrEqual(created?.updatedAt ?? 0);

    const anna = await join(room.code, "Anna");
    await waitForListing(room.code, (l) => l?.playerCount === 2);

    const host = await connect(room.code, room.token);
    host.sock.send({ t: "host:start", cid: "s" });
    await host.sock.next("ack", (m) => m.cid === "s");
    await waitForListing(room.code, (l) => l?.phase === "playing" && l.round === 1);

    host.sock.send({ t: "rename", cid: "r", name: "Hanna Neu" });
    await host.sock.next("ack", (m) => m.cid === "r");
    host.sock.send({ t: "host:settings", cid: "t", title: "Retro", maxPlayers: 20 });
    await host.sock.next("ack", (m) => m.cid === "t");
    await waitForListing(room.code, (l) => l?.hostName === "Hanna Neu" && l.title === "Retro" && l.maxPlayers === 20);

    host.sock.send({ t: "host:transfer", cid: "x", playerId: anna.playerId });
    await host.sock.next("ack", (m) => m.cid === "x");
    await waitForListing(room.code, (l) => l?.hostName === "Anna");

    const a = await connect(room.code, anna.token);
    a.sock.send({ t: "host:kick", cid: "k", playerId: room.playerId });
    await a.sock.next("ack", (m) => m.cid === "k");
    await waitForListing(room.code, (l) => l?.playerCount === 1);

    a.sock.send({ t: "host:close", cid: "c" });
    expect((await a.sock.closed()).code).toBe(CLOSE_CODES.ROOM_GONE);
    await waitForListing(room.code, (l) => l === undefined);
  });

  it("drops a room when it expires (alarm) and lists the most recently active room first", async () => {
    const older = await createRoom();
    const newer = await createRoom();
    await waitForListing(newer.code, (l) => l !== undefined);
    await waitForListing(older.code, (l) => l !== undefined);
    await join(older.code, "Anna"); // older room is now the most recently active one
    await waitForListing(older.code, (l) => l?.playerCount === 2);
    const codes = (await listedRooms()).map((r) => r.code);
    expect(codes.indexOf(older.code)).toBeLessThan(codes.indexOf(newer.code));

    await runInDurableObject(roomStub(newer.code), (_i, state) => {
      const row = state.storage.sql.exec<{ value: string }>("SELECT value FROM meta WHERE key = 'room'").one();
      const rec = { ...JSON.parse(row.value), lastActivityAt: Date.now() - 25 * 3600_000 };
      state.storage.sql.exec("UPDATE meta SET value = ? WHERE key = 'room'", JSON.stringify(rec));
    });
    expect(await runDurableObjectAlarm(roomStub(newer.code))).toBe(true);
    await waitForListing(newer.code, (l) => l === undefined);
  });

  it("refreshes the entry while a room is active (at most every 5 minutes, also across hibernation)", async () => {
    const room = await createRoom();
    const first = await waitForListing(room.code, (l) => l !== undefined);
    const { sock } = await connect(room.code, room.token);
    const updatedAt = async () => (await listedRooms()).find((r) => r.code === room.code)?.updatedAt;

    // woken up from hibernation: the next message does not re-report
    await evictDurableObject(roomStub(room.code));
    sock.send({ t: "resync" });
    await sock.next("welcome");
    await new Promise((r) => setTimeout(r, 50));
    expect(await updatedAt()).toBe(first?.updatedAt);

    // last report 5 minutes ago → the next message refreshes the entry
    await runInDurableObject(roomStub(room.code), (_i, state) => {
      const row = state.storage.sql.exec<{ value: string }>("SELECT value FROM meta WHERE key = 'room'").one();
      const rec = { ...JSON.parse(row.value), listedAt: Date.now() - 5 * 60_000 - 1000 };
      state.storage.sql.exec("UPDATE meta SET value = ? WHERE key = 'room'", JSON.stringify(rec));
    });
    await evictDurableObject(roomStub(room.code));
    sock.send({ t: "resync" });
    await sock.next("welcome");
    await waitForListing(room.code, (l) => (l?.updatedAt ?? 0) > (first?.updatedAt ?? 0));
  });

  it("never lists entries that look dead (missed removal report)", async () => {
    const now = Date.now();
    const base: ListingReport = {
      code: "DEAD2345",
      title: null,
      hostName: "Geist",
      phase: "lobby",
      round: 0,
      playerCount: 1,
      maxPlayers: 50,
      cardSize: 5,
      createdAt: now - 3 * 3600_000,
      updatedAt: now - 3 * 3600_000,
      ttlMs: 3600_000,
    };
    await hall().upsertRoom(base); // expired 2 h ago (TTL 1 h + 1 h grace)
    await hall().upsertRoom({ ...base, code: "OLD23456", createdAt: now - 8 * 24 * 3600_000, updatedAt: now });
    await hall().upsertRoom({
      ...base,
      code: "LIVE2345",
      updatedAt: now - 3600_000 - DIRECTORY_GRACE_MS + 60_000, // still within TTL + grace
    });
    const codes = (await listedRooms()).map((r) => r.code);
    expect(codes).toContain("LIVE2345");
    expect(codes).not.toContain("DEAD2345");
    expect(codes).not.toContain("OLD23456");
    await hall().removeRoom("LIVE2345");
  });

  it("is rate limited separately and generously (600 reads per minute and IP)", async () => {
    const ip = "10.99.99.99";
    const results = await Promise.all(Array.from({ length: 601 }, () => api("/api/rooms", { ip })));
    expect(results.filter((r) => r.status === 429)).toHaveLength(1);
    expect((await api("/api/rooms/ZZZZZZZZ", { ip })).status).toBe(404); // other limits unaffected
  });
});

describe("leaderboard", () => {
  it("scores real bingos by place: 3/2/1 points, place 4 counts as a bingo without points", async () => {
    const names = ["Anna", "Ben", "Cleo", "Dora"].map(uniqueName);
    const room = await createRoom({ settings: { cardSize: 3, freeCenter: true } });
    const players = [];
    for (const n of names) players.push(await join(room.code, n));
    const host = await connect(room.code, room.token);
    const socks = [];
    for (const p of players) socks.push((await connect(room.code, p.token)).sock);
    host.sock.send({ t: "host:start", cid: "s" });
    await host.sock.next("ack", (m) => m.cid === "s");
    for (const s of socks) await s.next("roundStarted");

    for (const [i, s] of socks.entries()) {
      for (const cell of rowCells(cardOf(s), 3, 0)) s.send({ t: "mark", cid: cid(), round: 1, cell });
      const b = await host.sock.next("bingo");
      expect(b.winner.place).toBe(i + 1);
    }

    await waitFor(async () => {
      const lb = await leaderboard();
      return names.every((n) => lb.entries.some((e) => e.name === n));
    });
    const lb = await leaderboard();
    expect(lb.minPlayers).toBe(2);
    const byName = (n: string) => lb.entries.find((e) => e.name === n);
    expect(byName(names[0] as string)).toMatchObject({ points: 3, wins: 1, seconds: 0, thirds: 0, bingos: 1 });
    expect(byName(names[1] as string)).toMatchObject({ points: 2, wins: 0, seconds: 1, thirds: 0, bingos: 1 });
    expect(byName(names[2] as string)).toMatchObject({ points: 1, wins: 0, seconds: 0, thirds: 1, bingos: 1 });
    expect(byName(names[3] as string)).toMatchObject({ points: 0, wins: 0, seconds: 0, thirds: 0, bingos: 1 });
    const order = lb.entries.map((e) => e.name).filter((n) => names.includes(n));
    expect(order).toEqual(names);
  });

  it("maps places to points", () => {
    expect([1, 2, 3, 4, 10].map(pointsFor)).toEqual([3, 2, 1, 0, 0]);
  });

  it("only counts rounds with enough players and ignores repeated reports", async () => {
    const solo = await hall().reportBingo(bingo({ playersInRound: 1 }));
    expect(solo).toEqual({ counted: false, reason: "too_few_players" });

    const report = bingo({ place: 2 });
    expect(await hall().reportBingo(report)).toMatchObject({ counted: true, points: 2 });
    expect(await hall().reportBingo(report)).toEqual({ counted: false, reason: "duplicate" });
    expect(await hall().reportBingo({ ...report, place: 1 })).toEqual({ counted: false, reason: "duplicate" });
    const entry = (await leaderboard()).entries.find((e) => e.name === report.name);
    expect(entry).toMatchObject({ points: 2, seconds: 1, bingos: 1 });

    // next round of the same room counts again
    expect(await hall().reportBingo({ ...report, roundNo: 2, place: 1 })).toMatchObject({ counted: true });
    const after = (await leaderboard()).entries.find((e) => e.name === report.name);
    expect(after).toMatchObject({ points: 5, wins: 1, seconds: 1, bingos: 2 });
  });

  it("does not count a solo round played for real", async () => {
    const name = uniqueName("Solo");
    const room = await createRoom({ host: { name }, settings: { cardSize: 3, freeCenter: true } });
    const host = await connect(room.code, room.token);
    host.sock.send({ t: "host:start", cid: "s" });
    const started = await host.sock.next("roundStarted");
    for (const cell of rowCells(started.card as CardView, 3, 0))
      host.sock.send({ t: "mark", cid: cid(), round: 1, cell });
    await host.sock.next("bingo");
    // the report goes out right after the bingo; a later report from the same room arrives after it (E-order)
    const marker = uniqueName("Marker");
    await join(room.code, marker);
    await waitForListing(room.code, (l) => l?.playerCount === 2);
    expect((await leaderboard()).entries.some((e) => e.name === name)).toBe(false);
  });

  it("keys entries by name: same key → one entry with the latest spelling", async () => {
    const base = uniqueName("Kevin");
    await hall().reportBingo(bingo({ name: base, place: 1 }));
    await hall().reportBingo(bingo({ name: `${base.toLowerCase()} `, place: 3 }));
    const entries = (await leaderboard()).entries.filter((e) => e.key === base.toLowerCase().replace(/\s/g, ""));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: base.toLowerCase(), points: 4, wins: 1, thirds: 1, bingos: 2 });
  });

  it("sorts by points, then wins, bingos and earlier lastAt", async () => {
    const lb = await leaderboard();
    for (let i = 1; i < lb.entries.length; i++) {
      const a = lb.entries[i - 1];
      const b = lb.entries[i];
      if (!a || !b) continue;
      const key = (e: typeof a) => [-e.points, -e.wins, -e.bingos, e.lastAt];
      const [ka, kb] = [key(a), key(b)];
      const cmp = ka.findIndex((v, k) => v !== kb[k]);
      if (cmp >= 0) expect(ka[cmp] as number).toBeLessThan(kb[cmp] as number);
    }
  });
});

describe("hall storage", () => {
  it("seeds the built-in terms once with their ids", async () => {
    const rows = await runInDurableObject(hall(), (_i: HallDO, state) =>
      state.storage.sql
        .exec<{ id: string; source: string; enabled: number }>("SELECT id, source, enabled FROM terms ORDER BY rowid")
        .toArray(),
    );
    expect(rows.map((r) => r.id)).toEqual(ACTIVE_DEFAULT_TERMS.map((t) => t.id));
    expect(rows.every((r) => r.source === "default" && r.enabled === 1)).toBe(true);
  });
});
