import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ACTIVE_DEFAULT_TERMS } from "../../src/shared/data/default-terms.de";
import type { CardView, FeedEvent } from "../../src/shared/model";
import { CLOSE_CODES, type ServerMessage } from "../../src/shared/protocol";
import { cid, connect, createRoom, join, TestSocket } from "./helpers";

/** Cells of row `r` that carry a term. */
const rowCells = (card: CardView, size: number, r: number): number[] =>
  Array.from({ length: size }, (_, k) => r * size + k).filter((i) => card.cells[i] !== null);

async function startedRoom(playerNames: string[] = ["Anna", "Ben"]) {
  const room = await createRoom();
  const players = [];
  for (const name of playerNames) players.push(await join(room.code, name));
  const host = await connect(room.code, room.token);
  const others = [];
  for (const p of players) others.push({ ...p, ...(await connect(room.code, p.token)) });
  host.sock.send({ t: "host:start", cid: "start" });
  await host.sock.next("ack", (m) => m.cid === "start");
  const hostStart = await host.sock.next("roundStarted");
  const starts = [];
  for (const o of others) starts.push(await o.sock.next("roundStarted"));
  return { room, host: { ...host, card: hostStart.card as CardView, start: hostStart }, others, starts };
}

function seqs(log: (ServerMessage | "pong")[]): number[] {
  return log.flatMap((m) => (m !== "pong" && "seq" in m && m.t !== "welcome" ? [m.seq] : []));
}

describe("hello / welcome", () => {
  it("answers hello with a full snapshot; lobby has no round and no card", async () => {
    const room = await createRoom({ settings: { title: "Retro", cardSize: 5, freeCenter: true } });
    const { welcome } = await connect(room.code, room.token);
    expect(welcome.you).toEqual({ playerId: room.playerId, isHost: true });
    expect(welcome.room).toMatchObject({
      code: room.code,
      title: "Retro",
      phase: "lobby",
      hostId: room.playerId,
      termCount: ACTIVE_DEFAULT_TERMS.length,
      locked: false,
    });
    expect(welcome.round).toBeNull();
    expect(welcome.card).toBeNull();
    expect(welcome.players).toEqual([
      { id: room.playerId, name: "Hanna Host", color: "c01", emoji: "🐧", isHost: true, online: true, progress: null },
    ]);
    expect(welcome.terms).toHaveLength(ACTIVE_DEFAULT_TERMS.length);
    expect(welcome.terms?.[0]).toEqual({ id: "d001", text: "Synergie", source: "default", enabled: true });
    expect(welcome.terms?.find((t) => t.id === "d034")?.text).toBe("Kurz zum Kontext …"); // defaults verbatim, no NFKC
  });

  it("only the host gets the term list", async () => {
    const room = await createRoom();
    const anna = await join(room.code, "Anna");
    const { welcome } = await connect(room.code, anna.token);
    expect(welcome.you.isHost).toBe(false);
    expect(welcome.terms).toBeUndefined();
  });

  it("closes with 4001 if the first message is not hello or the token is unknown", async () => {
    const room = await createRoom();
    const a = await TestSocket.open(room.code);
    a.send({ t: "mark", cid: "x", round: 1, cell: 0 });
    expect((await a.closed()).code).toBe(CLOSE_CODES.TOKEN_INVALID);
    const b = await TestSocket.open(room.code);
    b.send({ t: "hello", v: 1, token: "not-a-token" });
    expect((await b.closed()).code).toBe(CLOSE_CODES.TOKEN_INVALID);
    const c = await TestSocket.open(room.code);
    c.send("garbage");
    expect((await c.closed()).code).toBe(CLOSE_CODES.TOKEN_INVALID);
  });

  it("keeps the order of actions sent right after hello (before welcome arrives)", async () => {
    const room = await createRoom();
    const anna = await join(room.code, "Anna");
    const host = await connect(room.code, room.token);
    host.sock.send({ t: "host:start", cid: "s" });
    await host.sock.next("roundStarted");
    const a = await TestSocket.open(room.code);
    a.send({ t: "hello", v: 1, token: anna.token });
    a.send({ t: "mark", cid: "early", round: 1, cell: 0 });
    a.send({ t: "rename", cid: "early2", name: "Anna Banana" });
    const welcome = await a.next("welcome");
    expect(welcome.card?.marks).toBe(0);
    expect((await a.next("ack", (m) => m.cid === "early")).cid).toBe("early");
    expect((await a.next("ack", (m) => m.cid === "early2")).cid).toBe("early2");
    const marked = await a.next("marked");
    expect(marked.seq).toBeGreaterThan(welcome.seq);
    expect(a.closeEvent).toBeNull();
  });

  it("closes with 4400 on a protocol version mismatch", async () => {
    const room = await createRoom();
    const s = await TestSocket.open(room.code);
    s.send({ t: "hello", v: 99, token: room.token });
    expect((await s.closed()).code).toBe(CLOSE_CODES.VERSION);
  });

  it("answers the heartbeat ping with pong via auto-response", async () => {
    const room = await createRoom();
    const { sock } = await connect(room.code, room.token);
    sock.send("ping");
    expect(await sock.nextPong()).toBe("pong");
    const ts = await runInDurableObject(env.ROOMS.getByName(room.code), (_i, state) =>
      state.getWebSockets().map((ws) => state.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? null),
    );
    expect(ts.some((t) => t !== null && Date.now() - t < 5000)).toBe(true);
  });

  it("broadcasts presence when a second player connects and disconnects", async () => {
    const room = await createRoom();
    const anna = await join(room.code, "Anna");
    const host = await connect(room.code, room.token);
    const a = await connect(room.code, anna.token);
    expect(a.welcome.players.find((p) => p.id === anna.playerId)?.online).toBe(true);
    const on = await host.sock.next("presence", (m) => m.playerId === anna.playerId);
    expect(on.online).toBe(true);
    a.sock.close();
    const off = await host.sock.next("presence", (m) => m.playerId === anna.playerId && !m.online);
    expect(off.seq).toBeGreaterThan(on.seq);
    // the joining socket itself never sees broadcasts older than its welcome
    expect(seqs(a.sock.log).every((s) => s > a.welcome.seq)).toBe(true);
  });
});

describe("rounds and marking", () => {
  it("host:start deals a card to everyone; marks are broadcast with strictly increasing seq", async () => {
    const { host, others, starts } = await startedRoom();
    const anna = others[0] as (typeof others)[number];
    expect(host.start.round).toMatchObject({ no: 1, cardSize: 5, freeCenter: true, winners: [] });
    expect(host.card.cells).toHaveLength(25);
    expect(host.card.cells[12]).toBeNull();
    expect(new Set(host.card.cells.filter(Boolean).map((c) => c?.id)).size).toBe(24);
    expect(starts[0]?.seq).toBe(host.start.seq); // same seq for everyone, individual cards
    expect(starts[0]?.card?.cells).not.toEqual(host.card.cells);

    anna.sock.send({ t: "mark", cid: "m1", round: 1, cell: 0 });
    await anna.sock.next("ack", (m) => m.cid === "m1");
    const seen = await host.sock.next("marked");
    expect(seen.ev).toMatchObject({ type: "marked", playerId: anna.playerId, name: "Anna", cell: 0, round: 1 });
    expect(seen.progress).toMatchObject({ playerId: anna.playerId, marked: 1, cells: 24, toBingo: 3, place: null });
    expect(seen.progress.grid).toBe(1 | (1 << 12));

    // idempotent: marking again only acks
    anna.sock.send({ t: "mark", cid: "m2", round: 1, cell: 0 });
    await anna.sock.next("ack", (m) => m.cid === "m2");
    anna.sock.send({ t: "unmark", cid: "u1", round: 1, cell: 0 });
    const un = await host.sock.next("unmarked");
    expect(un.ev.refSeq).toBe(seen.seq);
    expect(un.progress.marked).toBe(0);
    expect(host.sock.pending().filter((m) => m !== "pong" && m.t === "marked")).toHaveLength(0);

    for (const s of [host.sock, anna.sock]) {
      const list = seqs(s.log);
      expect(list).toEqual([...list].sort((a, b) => a - b));
      expect(new Set(list).size).toBe(list.length);
    }
  });

  it("rejects marks in the lobby, on stale rounds, the free field and out-of-range cells", async () => {
    const room = await createRoom();
    const { sock } = await connect(room.code, room.token);
    sock.send({ t: "mark", cid: "a", round: 1, cell: 0 });
    expect((await sock.next("error", (m) => m.cid === "a")).code).toBe("round_not_running");
    sock.send({ t: "host:start", cid: "s" });
    await sock.next("ack", (m) => m.cid === "s");
    sock.send({ t: "mark", cid: "b", round: 1, cell: 12 });
    expect((await sock.next("error", (m) => m.cid === "b")).code).toBe("cell_invalid");
    sock.send({ t: "mark", cid: "c", round: 1, cell: 25 });
    expect((await sock.next("error", (m) => m.cid === "c")).code).toBe("bad_request"); // schema: cell ≤ 24
    sock.send({ t: "host:newRound", cid: "n" });
    await sock.next("ack", (m) => m.cid === "n");
    sock.send({ t: "mark", cid: "d", round: 1, cell: 0 });
    const err = await sock.next("error", (m) => m.cid === "d");
    expect(err.code).toBe("stale_round");
    expect(err.message).toBe("Diese Runde ist bereits vorbei.");
  });

  it("assigns places in processing order, locks the winning line and survives a reconnect", async () => {
    const { room, host, others } = await startedRoom(["Ben", "Cleo"]);
    const [ben, cleo] = others as [(typeof others)[number], (typeof others)[number]];
    const cardOf = (sock: TestSocket) =>
      (sock.log.find((m) => m !== "pong" && m.t === "roundStarted") as Extract<ServerMessage, { t: "roundStarted" }>)
        .card as CardView;
    const benRow = rowCells(cardOf(ben.sock), 5, 0);
    const cleoRow = rowCells(cardOf(cleo.sock), 5, 4);
    for (const cell of benRow) ben.sock.send({ t: "mark", cid: cid(), round: 1, cell });
    const first = await host.sock.next("bingo");
    expect(first.winner).toMatchObject({
      playerId: ben.playerId,
      name: "Ben",
      place: 1,
      line: { kind: "row", index: 0 },
    });
    expect(first.ev).toMatchObject({ type: "bingo", place: 1, playerId: ben.playerId });
    for (const cell of cleoRow) cleo.sock.send({ t: "mark", cid: cid(), round: 1, cell });
    const second = await host.sock.next("bingo");
    expect(second.winner).toMatchObject({ playerId: cleo.playerId, place: 2, line: { kind: "row", index: 4 } });
    expect(second.seq).toBeGreaterThan(first.seq);
    const benMarked = await ben.sock.next("marked", (m) => m.progress.place === 1);
    expect(benMarked.progress).toMatchObject({ toBingo: 0, marked: 5 });

    await new Promise((r) => setTimeout(r, 250)); // let the 5/s mark bucket refill
    ben.sock.send({ t: "unmark", cid: "lock", round: 1, cell: benRow[0] });
    const locked = await ben.sock.next("error", (m) => m.cid === "lock");
    expect(locked.code).toBe("cell_locked");

    // reconnect with the same token → same card, same marks, place and winners in the snapshot
    ben.sock.close();
    await host.sock.next("presence", (m) => m.playerId === ben.playerId && !m.online);
    const again = await connect(room.code, ben.token);
    const expectedMarks = benRow.reduce((m, c) => m | (1 << c), 0);
    expect(again.welcome.card).toEqual({
      ...cardOf(ben.sock),
      marks: expectedMarks,
      place: 1,
      winningLine: { kind: "row", index: 0 },
    });
    expect(again.welcome.round?.winners.map((w) => [w.name, w.place])).toEqual([
      ["Ben", 1],
      ["Cleo", 2],
    ]);
    expect(again.welcome.players.find((p) => p.id === ben.playerId)?.progress).toMatchObject({ place: 1, toBingo: 0 });
    const feedTypes = again.welcome.feed.map((e: FeedEvent) => e.type);
    expect(feedTypes.filter((t) => t === "bingo")).toHaveLength(2);
  });

  it("late joiners get a card immediately", async () => {
    const { room, host } = await startedRoom(["Anna"]);
    const late = await join(room.code, "Spät");
    const joined = await host.sock.next("player", (m) => m.player.id === late.playerId);
    expect(joined.ev).toMatchObject({ type: "joined", name: "Spät" });
    expect(joined.player.progress).toMatchObject({ marked: 0, cells: 24 });
    const { welcome } = await connect(room.code, late.token);
    expect(welcome.card?.cells).toHaveLength(25);
    expect(welcome.round?.no).toBe(1);
  });

  it("a new round deals new cards to all players, including offline ones, from a pool snapshot", async () => {
    const room = await createRoom();
    const offline = await join(room.code, "Offline Olli");
    const { sock } = await connect(room.code, room.token);
    sock.send({ t: "host:start", cid: "s" });
    await sock.next("ack");
    const r1 = await sock.next("roundStarted");
    sock.send({ t: "host:terms", cid: "t", add: [], disable: ["d001", "d002"], enable: [] });
    await sock.next("ack", (m) => m.cid === "t");
    sock.send({ t: "host:newRound", cid: "n", settings: { cardSize: 4 } });
    const ended = await sock.next("roundEnded");
    expect(ended.roundNo).toBe(1);
    const r2 = await sock.next("roundStarted");
    expect(r2.seq).toBeGreaterThan(ended.seq);
    expect(r2.round).toMatchObject({ no: 2, cardSize: 4, freeCenter: false });
    expect(r2.card?.cells).toHaveLength(16);
    expect(r2.card?.cells).not.toEqual(r1.card?.cells);
    expect(r2.players.every((p) => p.progress?.marked === 0)).toBe(true);

    const stub = env.ROOMS.getByName(room.code);
    const rows = await runInDurableObject(stub, (_i, state) => ({
      cards: state.storage.sql
        .exec<{ player_id: string; cells_json: string }>("SELECT player_id, cells_json FROM cards WHERE round_no = 2")
        .toArray(),
      pool: state.storage.sql.exec<{ pool_json: string }>("SELECT pool_json FROM rounds WHERE no = 2").one().pool_json,
    }));
    expect(rows.cards.map((c) => c.player_id).sort()).toEqual([offline.playerId, room.playerId].sort());
    const pool = JSON.parse(rows.pool) as string[];
    expect(pool).not.toContain("d001");
    expect(pool).toHaveLength(ACTIVE_DEFAULT_TERMS.length - 2);
    for (const c of rows.cards) for (const id of JSON.parse(c.cells_json) as string[]) expect(pool).toContain(id);
  });
});
