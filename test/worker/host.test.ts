import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ACTIVE_DEFAULT_TERMS } from "../../src/shared/data/default-terms.de";
import { CLOSE_CODES } from "../../src/shared/protocol";
import { api, connect, createRoom, join, TestSocket } from "./helpers";

async function roomWithAnna() {
  const room = await createRoom({ host: { name: "Hanna Host" } });
  const anna = await join(room.code, "Anna");
  const host = await connect(room.code, room.token);
  const a = await connect(room.code, anna.token);
  await host.sock.next("presence", (m) => m.playerId === anna.playerId);
  return { room, anna, host: host.sock, a: a.sock };
}

describe("host rights", () => {
  it("rejects every host:* message from a non-host with forbidden", async () => {
    const { anna, a } = await roomWithAnna();
    const msgs = [
      { t: "host:start", cid: "1" },
      { t: "host:newRound", cid: "2" },
      { t: "host:terms", cid: "3", add: ["Neu"], disable: [], enable: [] },
      { t: "host:settings", cid: "4", title: "x" },
      { t: "host:kick", cid: "5", playerId: anna.playerId },
      { t: "host:transfer", cid: "6", playerId: anna.playerId },
      { t: "host:close", cid: "7" },
    ];
    for (const m of msgs) {
      a.send(m);
      const err = await a.next("error", (e) => e.cid === m.cid);
      expect(err.code).toBe("forbidden");
      await new Promise((r) => setTimeout(r, 510)); // host:* bucket is 2/s
    }
  }, 10_000);

  it("kick closes the target with 4003, frees the name and invalidates the token", async () => {
    const { room, anna, host, a } = await roomWithAnna();
    host.send({ t: "host:kick", cid: "k", playerId: anna.playerId });
    await host.next("ack", (m) => m.cid === "k");
    const left = await host.next("playerLeft");
    expect(left.ev).toMatchObject({ type: "left", playerId: anna.playerId, name: "Anna", reason: "kicked" });
    expect((await a.closed()).code).toBe(CLOSE_CODES.KICKED);

    const retry = await TestSocket.open(room.code);
    retry.send({ t: "hello", v: 1, token: anna.token });
    expect((await retry.closed()).code).toBe(CLOSE_CODES.KICKED);

    const again = await join(room.code, "Anna");
    expect(again).toMatchObject({ name: "Anna", nameAdjusted: false });
  });

  it("transfer moves the host role; the new host receives the term list", async () => {
    const { anna, host, a } = await roomWithAnna();
    host.send({ t: "host:transfer", cid: "t", playerId: anna.playerId });
    await host.next("ack", (m) => m.cid === "t");
    const onHost = await host.next("room");
    const onAnna = await a.next("room");
    expect(onAnna.room.hostId).toBe(anna.playerId);
    expect(onAnna.ev).toMatchObject({ type: "hostChanged", to: anna.playerId, toName: "Anna", reason: "transfer" });
    expect(onAnna.terms).toHaveLength(ACTIVE_DEFAULT_TERMS.length);
    expect(onHost.terms).toBeUndefined();
    host.send({ t: "host:start", cid: "s" });
    expect((await host.next("error", (m) => m.cid === "s")).code).toBe("forbidden");
  });

  it("host:terms validates, dedupes and broadcasts the new term count", async () => {
    const { host, a } = await roomWithAnna();
    host.send({ t: "host:terms", cid: "dup", add: ["  SYNERGIE "], disable: [], enable: [] });
    const dup = await host.next("error", (m) => m.cid === "dup");
    expect(dup).toMatchObject({ code: "terms_invalid", message: "„SYNERGIE“ steht schon drin." });

    host.send({
      t: "host:terms",
      cid: "ok",
      add: ["Das ist ein Prio-1-Thema", ""],
      disable: ["d001", "d002"],
      enable: [],
    });
    await host.next("ack", (m) => m.cid === "ok");
    const r = await host.next("room");
    expect(r.ev).toMatchObject({ type: "termsChanged", added: 1, disabled: 2, enabled: 0 });
    expect(r.room.termCount).toBe(ACTIVE_DEFAULT_TERMS.length - 2 + 1);
    expect(r.terms?.find((t) => t.text === "Das ist ein Prio-1-Thema")).toMatchObject({
      source: "custom",
      enabled: true,
    });
    expect(r.terms?.find((t) => t.id === "d001")?.enabled).toBe(false);
    const forAnna = await a.next("room");
    expect(forAnna.terms).toBeUndefined();
    expect(forAnna.room.termCount).toBe(ACTIVE_DEFAULT_TERMS.length - 2 + 1);

    await new Promise((r2) => setTimeout(r2, 600));
    // disable every remaining default → only the one custom term is left
    const many = ACTIVE_DEFAULT_TERMS.slice(2).map((t) => t.id);
    host.send({ t: "host:terms", cid: "small", add: [], disable: many, enable: [] });
    const small = await host.next("error", (m) => m.cid === "small");
    expect(small.code).toBe("pool_too_small");
    expect(small.message).toContain("mindestens 24");
  });

  it("host:settings updates title, size and max players", async () => {
    const { host } = await roomWithAnna();
    host.send({
      t: "host:settings",
      cid: "s",
      title: "  Sprint\u202E Review ",
      cardSize: 3,
      freeCenter: false,
      maxPlayers: 10,
    });
    await host.next("ack", (m) => m.cid === "s");
    const r = await host.next("room");
    expect(r.room.settings).toEqual({ title: "Sprint Review", cardSize: 3, freeCenter: false, maxPlayers: 10 });
    expect(r.room.title).toBe("Sprint Review");
    host.send({ t: "host:start", cid: "go" });
    const started = await host.next("roundStarted");
    expect(started.round).toMatchObject({ cardSize: 3, freeCenter: false });
    expect(started.card?.cells).toHaveLength(9);
  });

  it("host:close closes every socket with 4004 and deletes the room", async () => {
    const { room, host, a } = await roomWithAnna();
    host.send({ t: "host:close", cid: "c" });
    await host.next("ack", (m) => m.cid === "c");
    expect((await a.closed()).code).toBe(CLOSE_CODES.ROOM_GONE);
    expect((await host.closed()).code).toBe(CLOSE_CODES.ROOM_GONE);
    expect((await api(`/api/rooms/${room.code}`)).status).toBe(404);
    const left = await runInDurableObject(env.ROOMS.getByName(room.code), async (_i, state) => ({
      tables: state.storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().length,
      alarm: await state.storage.getAlarm(),
    }));
    expect(left).toEqual({ tables: 0, alarm: null });
  });
});

describe("own player", () => {
  it("rename: collisions are rejected with a suggestion, success is broadcast with a feed entry", async () => {
    const { anna, host, a } = await roomWithAnna();
    a.send({ t: "rename", cid: "r1", name: "hanna-host" });
    const taken = await a.next("error", (m) => m.cid === "r1");
    expect(taken.code).toBe("name_taken");
    expect(taken.message).toContain("„hanna-host 2“");
    a.send({ t: "rename", cid: "r2", name: "Agile Ameise" });
    await a.next("ack", (m) => m.cid === "r2");
    const upd = await host.next("player", (m) => m.player.id === anna.playerId);
    expect(upd.player.name).toBe("Agile Ameise");
    expect(upd.ev).toMatchObject({ type: "renamed", from: "Anna", to: "Agile Ameise" });
    a.send({ t: "rename", cid: "r3", name: "\u0000" });
    expect((await a.next("error", (m) => m.cid === "r3")).code).toBe("name_invalid");
  });

  it("avatar: palette and emoji list are enforced", async () => {
    const { anna, host, a } = await roomWithAnna();
    a.send({ t: "avatar", cid: "v1", color: "c09", emoji: "🦊" });
    await a.next("ack", (m) => m.cid === "v1");
    const upd = await host.next("player", (m) => m.player.id === anna.playerId);
    expect(upd.player).toMatchObject({ color: "c09", emoji: "🦊" });
    expect(upd.ev).toBeUndefined();
    a.send({ t: "avatar", cid: "v2", color: "#ff0000", emoji: null });
    expect((await a.next("error", (m) => m.cid === "v2")).code).toBe("bad_request");
    a.send({ t: "avatar", cid: "v3", color: "c01", emoji: "🗂" }); // without VS16 → list spelling
    await a.next("ack", (m) => m.cid === "v3");
    expect((await host.next("player", (m) => m.player.id === anna.playerId)).player.emoji).toBe("🗂️");
  });

  it("leave frees the name, invalidates the token (4001) and hands over the host role", async () => {
    const { room, anna, host, a } = await roomWithAnna();
    host.send({ t: "leave" });
    const left = await a.next("playerLeft");
    expect(left.ev).toMatchObject({ reason: "left", playerId: room.playerId });
    const hostMsg = await a.next("room");
    expect(hostMsg.room.hostId).toBe(anna.playerId);
    expect(hostMsg.ev).toMatchObject({ type: "hostChanged", reason: "auto", to: anna.playerId });
    expect((await host.closed()).code).toBe(1000);
    const retry = await TestSocket.open(room.code);
    retry.send({ t: "hello", v: 1, token: room.token });
    expect((await retry.closed()).code).toBe(CLOSE_CODES.TOKEN_INVALID);
    expect(await join(room.code, "Hanna Host")).toMatchObject({ nameAdjusted: false });
  });
});

describe("socket limits", () => {
  it("allows 3 sockets per player and replaces the oldest with 4009", async () => {
    const room = await createRoom();
    const s1 = await connect(room.code, room.token);
    const s2 = await connect(room.code, room.token);
    const s3 = await connect(room.code, room.token);
    expect(s3.welcome.players[0]?.online).toBe(true);
    const s4 = await connect(room.code, room.token);
    expect((await s1.sock.closed()).code).toBe(CLOSE_CODES.REPLACED);
    expect(s2.sock.closeEvent).toBeNull();
    s4.sock.send({ t: "resync" });
    const w = await s4.sock.next("welcome");
    expect(w.players[0]?.online).toBe(true);
    void s3;
  });

  it("30 fast marks → rate_limited, then close 4008", async () => {
    const room = await createRoom();
    const { sock } = await connect(room.code, room.token);
    sock.send({ t: "host:start", cid: "s" });
    await sock.next("roundStarted");
    for (let i = 0; i < 30; i++) sock.send({ t: "mark", cid: `m${i}`, round: 1, cell: i % 12 });
    const err = await sock.next("error");
    expect(err).toMatchObject({ code: "rate_limited", message: "Zu viele Anfragen – bitte kurz warten." });
    expect((await sock.closed()).code).toBe(CLOSE_CODES.POLICY);
  });

  it("rejects messages over 4 KB, binary frames and unknown types", async () => {
    const room = await createRoom();
    const { sock } = await connect(room.code, room.token);
    sock.send({ t: "rename", cid: "big", name: "x".repeat(5000) });
    expect((await sock.next("error")).code).toBe("too_large");
    sock.ws.send(new Uint8Array([1, 2, 3]));
    expect((await sock.next("error")).code).toBe("bad_request");
    await new Promise((r) => setTimeout(r, 50));
    expect(sock.closeEvent).toBeNull();
    sock.send({ t: "react", cid: "x", refSeq: 1, emoji: "👍" });
    expect((await sock.next("error")).code).toBe("bad_request");
    // third protocol violation within 60 s closes the socket
    expect((await sock.closed()).code).toBe(CLOSE_CODES.POLICY);
  });
});
