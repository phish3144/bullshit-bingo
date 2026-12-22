import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ACTIVE_DEFAULT_TERMS } from "../../src/shared/data/default-terms.de";
import type { CardView } from "../../src/shared/model";
import { CLOSE_CODES } from "../../src/shared/protocol";
import type { SocketAttachment } from "../../src/worker/room/sockets";
import type { RoomDO } from "../../src/worker/room-do";
import { api, connect, createRoom, join, TestSocket } from "./helpers";

const stubOf = (code: string) => env.ROOMS.getByName(code);

/** Rewrites fields of the stored room record (the alarm always reloads from SQLite). */
async function patchRoomRecord(code: string, patch: Record<string, unknown>): Promise<void> {
  await runInDurableObject(stubOf(code), (_i, state) => {
    const row = state.storage.sql.exec<{ value: string }>("SELECT value FROM meta WHERE key = 'room'").one();
    const room = { ...JSON.parse(row.value), ...patch };
    state.storage.sql.exec("UPDATE meta SET value = ? WHERE key = 'room'", JSON.stringify(room));
  });
}

async function patchAttachments(
  code: string,
  playerId: string | null,
  patch: Partial<SocketAttachment>,
): Promise<void> {
  await runInDurableObject(stubOf(code), (_i, state) => {
    for (const ws of state.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment;
      if (att.playerId === playerId) ws.serializeAttachment({ ...att, ...patch });
    }
  });
}

describe("hibernation / eviction", () => {
  it("restores everything from SQLite and attachments after eviction", async () => {
    const room = await createRoom();
    const anna = await join(room.code, "Anna");
    const host = await connect(room.code, room.token);
    const a = await connect(room.code, anna.token);
    host.sock.send({ t: "host:start", cid: "s" });
    const started = await a.sock.next("roundStarted");
    const card = started.card as CardView;
    a.sock.send({ t: "mark", cid: "m1", round: 1, cell: 0 });
    const m1 = await host.sock.next("marked");

    const stub = stubOf(room.code);
    await runInDurableObject(stub, (instance: RoomDO) => {
      (instance as unknown as { marker?: number }).marker = 42;
    });
    await evictDurableObject(stub); // hibernates the sockets
    expect(
      await runInDurableObject(stub, (instance: RoomDO) => (instance as unknown as { marker?: number }).marker),
    ).toBeUndefined();

    // existing socket: attachment still maps it to Anna
    a.sock.send({ t: "mark", cid: "m2", round: 1, cell: 1 });
    await a.sock.next("ack", (m) => m.cid === "m2");
    const m2 = await host.sock.next("marked");
    expect(m2.seq).toBe(m1.seq + 1);
    expect(m2.progress).toMatchObject({ playerId: anna.playerId, marked: 2 });

    // new socket: snapshot from SQLite
    const again = await connect(room.code, anna.token);
    expect(again.welcome.card).toEqual({ ...card, marks: 0b11 });
    expect(again.welcome.feed.at(-1)).toMatchObject({ type: "marked", cell: 1 });

    // heartbeat keeps working on hibernated sockets
    host.sock.send("ping");
    expect(await host.sock.nextPong()).toBe("pong");
  });
});

describe("alarm", () => {
  it("is scheduled on creation and reschedules itself while the room is alive", async () => {
    const room = await createRoom();
    const stub = stubOf(room.code);
    const alarm = await runInDurableObject(stub, (_i, state) => state.storage.getAlarm());
    expect(alarm).not.toBeNull();
    expect(alarm as number).toBeGreaterThan(Date.now() + 23 * 3600_000);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await runInDurableObject(stub, (_i, state) => state.storage.getAlarm())).not.toBeNull();
    expect((await api(`/api/rooms/${room.code}`)).status).toBe(200);
  });

  it("deletes a room after 24 h without activity and closes sockets with 4004", async () => {
    const room = await createRoom();
    const { sock } = await connect(room.code, room.token);
    await patchRoomRecord(room.code, { lastActivityAt: Date.now() - 25 * 3600_000 });
    expect(await runDurableObjectAlarm(stubOf(room.code))).toBe(true);
    expect((await sock.closed()).code).toBe(CLOSE_CODES.ROOM_GONE);
    expect((await api(`/api/rooms/${room.code}`)).status).toBe(404);
    const left = await runInDurableObject(stubOf(room.code), async (_i, state) => ({
      tables: state.storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().length,
      alarm: await state.storage.getAlarm(),
    }));
    expect(left).toEqual({ tables: 0, alarm: null });
  });

  it("deletes a room after 7 days even if it is active", async () => {
    const room = await createRoom();
    await patchRoomRecord(room.code, { createdAt: Date.now() - 8 * 24 * 3600_000 });
    expect(await runDurableObjectAlarm(stubOf(room.code))).toBe(true);
    expect((await api(`/api/rooms/${room.code}`)).status).toBe(404);
  });

  it("hands the host role to the longest-present online player after 90 s offline", async () => {
    const room = await createRoom();
    const anna = await join(room.code, "Anna");
    const ben = await join(room.code, "Ben");
    const host = await connect(room.code, room.token);
    const b = await connect(room.code, ben.token); // Ben connects first, but Anna joined earlier
    const a = await connect(room.code, anna.token);
    host.sock.close();
    await a.sock.next("presence", (m) => m.playerId === room.playerId && !m.online);

    // within the grace period nothing happens
    expect(await runDurableObjectAlarm(stubOf(room.code))).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(a.sock.pending().some((m) => m !== "pong" && m.t === "room")).toBe(false);

    await runInDurableObject(stubOf(room.code), (_i, state) => {
      state.storage.sql.exec("UPDATE players SET last_seen_at = ? WHERE id = ?", Date.now() - 91_000, room.playerId);
    });
    expect(await runDurableObjectAlarm(stubOf(room.code))).toBe(true);
    const r = await a.sock.next("room");
    expect(r.room.hostId).toBe(anna.playerId);
    expect(r.ev).toMatchObject({
      type: "hostChanged",
      from: room.playerId,
      to: anna.playerId,
      toName: "Anna",
      reason: "auto",
    });
    expect(r.terms).toHaveLength(ACTIVE_DEFAULT_TERMS.length);
    expect((await b.sock.next("room")).terms).toBeUndefined();

    // the old host comes back as a normal player
    const back = await connect(room.code, room.token);
    expect(back.welcome.you.isHost).toBe(false);
    expect(back.welcome.room.hostId).toBe(anna.playerId);
  });

  it("closes silent sockets (no pong for > 75 s) and reports the player offline; pinging sockets stay", async () => {
    const room = await createRoom();
    const anna = await join(room.code, "Anna");
    const host = await connect(room.code, room.token);
    const a = await connect(room.code, anna.token);
    await host.sock.next("presence", (m) => m.playerId === anna.playerId && m.online);
    host.sock.send("ping");
    await host.sock.nextPong();
    const old = Date.now() - 80_000;
    await patchAttachments(room.code, anna.playerId, { since: old });
    await patchAttachments(room.code, room.playerId, { since: old });
    expect(await runDurableObjectAlarm(stubOf(room.code))).toBe(true);
    expect((await a.sock.closed()).code).toBe(1000);
    const off = await host.sock.next("presence", (m) => m.playerId === anna.playerId);
    expect(off.online).toBe(false);
    expect(host.sock.closeEvent).toBeNull();
  });

  it("counts client messages as a sign of life", async () => {
    const room = await createRoom();
    const { sock } = await connect(room.code, room.token);
    await patchAttachments(room.code, room.playerId, { since: Date.now() - 80_000 });
    sock.send({ t: "resync" }); // no heartbeat, but a regular message
    await sock.next("welcome");
    expect(await runDurableObjectAlarm(stubOf(room.code))).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(sock.closeEvent).toBeNull();
  });

  it("closes sockets that never say hello after 30 s", async () => {
    const room = await createRoom();
    const pending = await TestSocket.open(room.code);
    await patchAttachments(room.code, null, { since: Date.now() - 31_000 });
    expect(await runDurableObjectAlarm(stubOf(room.code))).toBe(true);
    expect((await pending.closed()).code).toBe(CLOSE_CODES.TOKEN_INVALID);
  });
});

describe("cards", () => {
  it("re-rolls cards that equal another card of the round", async () => {
    // 3×3 with free centre and exactly 8 terms: only 8! = 40,320 layouts, so 2,000 random cards would collide ~50 times.
    const room = await createRoom();
    const signatures = await runInDurableObject(stubOf(room.code), (instance: RoomDO) => {
      const pool = ["d001", "d002", "d003", "d004", "d005", "d006", "d007", "d008"];
      const round = { no: 99, startedAt: Date.now(), endedAt: null, cardSize: 3 as const, freeCenter: true, pool };
      const seen = new Set<string>();
      const out: string[] = [];
      instance.engine.run(() => {
        for (let i = 0; i < 2000; i++) out.push(instance.engine.dealCard(round, `p_test${i}`, seen).cells.join(","));
      });
      return out;
    });
    expect(new Set(signatures).size).toBe(2000);
    const stored = await runInDurableObject(stubOf(room.code), (_i, state) =>
      state.storage.sql
        .exec<{ n: number; seeds: number }>(
          "SELECT COUNT(*) AS n, COUNT(DISTINCT seed) AS seeds FROM cards WHERE round_no = 99",
        )
        .one(),
    );
    expect(stored).toEqual({ n: 2000, seeds: 2000 });
  });
});

describe("limits", () => {
  it("keeps at most 20 pending sockets (oldest closed with 4008)", async () => {
    const room = await createRoom();
    const sockets: TestSocket[] = [];
    for (let i = 0; i < 21; i++) sockets.push(await TestSocket.open(room.code));
    expect((await sockets[0]?.closed())?.code).toBe(CLOSE_CODES.POLICY);
    expect(sockets[1]?.closeEvent).toBeNull();
  });

  it("keeps the newest 200 feed events and sends the newest 50 in welcome", async () => {
    const room = await createRoom();
    const stub = stubOf(room.code);
    await runInDurableObject(stub, (instance: RoomDO) => {
      instance.engine.run(() => {
        for (let i = 0; i < 260; i++)
          instance.engine.emit("termsChanged", { added: i, disabled: 0, enabled: 0 }, Date.now());
      });
    });
    const stats = await runInDurableObject(stub, (_i, state) =>
      state.storage.sql
        .exec<{ n: number; lo: number; hi: number }>("SELECT COUNT(*) AS n, MIN(seq) AS lo, MAX(seq) AS hi FROM events")
        .one(),
    );
    expect(stats).toEqual({ n: 200, lo: 61, hi: 260 });
    const { welcome } = await connect(room.code, room.token);
    expect(welcome.feed).toHaveLength(50);
    expect(welcome.feed[0]?.seq).toBe(211);
    expect(welcome.feed.at(-1)).toMatchObject({ seq: 260, type: "termsChanged", added: 259 });
    expect(welcome.seq).toBe(261); // + the host's own presence broadcast
  });
});
