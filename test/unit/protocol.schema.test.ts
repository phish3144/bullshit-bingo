import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "../../src/shared/protocol";
import { parseClientMessage, parseCreateRoomRequest, parseJoinRequest } from "../../src/shared/protocol.schema";

const valid: unknown[] = [
  { t: "hello", v: 1, token: "q3Zk".repeat(10) },
  { t: "mark", cid: "c17", round: 2, cell: 7 },
  { t: "unmark", cid: "c18", round: 2, cell: 24 },
  { t: "rename", cid: "c1", name: "Agile Ameise" },
  { t: "avatar", cid: "c2", color: "c03", emoji: "🐧" },
  { t: "avatar", cid: "c3", color: "c03", emoji: null },
  { t: "resync" },
  { t: "leave" },
  { t: "host:start", cid: "c4" },
  { t: "host:newRound", cid: "c5" },
  { t: "host:newRound", cid: "c18", settings: { cardSize: 4 } },
  { t: "host:terms", cid: "c6", add: ["Neu"], disable: ["d001"], enable: [] },
  { t: "host:settings", cid: "c7", title: null, cardSize: 3, freeCenter: false, maxPlayers: 20 },
  { t: "host:settings", cid: "c8" },
  { t: "host:kick", cid: "c9", playerId: "p_8k2m4x9q1z" },
  { t: "host:transfer", cid: "c10", playerId: "p_8k2m4x9q1z" },
  { t: "host:close", cid: "c11" },
];

const invalid: [string, unknown][] = [
  ["unknown type", { t: "react", cid: "x", refSeq: 1, emoji: "👍" }],
  ["no type", { cid: "x" }],
  ["not an object", "mark"],
  ["null", null],
  ["array", [{ t: "resync" }]],
  ["hello without token", { t: "hello", v: 1 }],
  ["hello spectator (M2)", { t: "hello", v: 1, spectator: true }],
  ["hello non-integer v", { t: "hello", v: 1.5, token: "x" }],
  ["mark without cid", { t: "mark", round: 1, cell: 0 }],
  ["mark empty cid", { t: "mark", cid: "", round: 1, cell: 0 }],
  ["mark cid too long", { t: "mark", cid: "x".repeat(65), round: 1, cell: 0 }],
  ["mark cell 25", { t: "mark", cid: "a", round: 1, cell: 25 }],
  ["mark cell -1", { t: "mark", cid: "a", round: 1, cell: -1 }],
  ["mark cell as string", { t: "mark", cid: "a", round: 1, cell: "1" }],
  ["mark round 0", { t: "mark", cid: "a", round: 0, cell: 1 }],
  ["rename name too long", { t: "rename", cid: "a", name: "x".repeat(201) }],
  ["newRound cardSize 6", { t: "host:newRound", cid: "a", settings: { cardSize: 6 } }],
  ["settings maxPlayers 101", { t: "host:settings", cid: "a", maxPlayers: 101 }],
  ["settings maxPlayers 1", { t: "host:settings", cid: "a", maxPlayers: 1 }],
  ["terms add not array", { t: "host:terms", cid: "a", add: "x", disable: [], enable: [] }],
  ["terms add oversized", { t: "host:terms", cid: "a", add: Array(201).fill("x"), disable: [], enable: [] }],
  ["kick without playerId", { t: "host:kick", cid: "a" }],
];

describe("ClientMessage schema", () => {
  it.each(valid.map((m) => [JSON.stringify(m), m]))("accepts %s", (_s, msg) => {
    const r = parseClientMessage(msg);
    expect(r.ok).toBe(true);
  });

  it.each(invalid)("rejects %s", (_name, msg) => {
    expect(parseClientMessage(msg).ok).toBe(false);
  });

  it("strips unknown keys and fills defaults", () => {
    const r = parseClientMessage({ t: "mark", cid: "a", round: 1, cell: 3, evil: "<script>" });
    expect(r).toEqual({ ok: true, value: { t: "mark", cid: "a", round: 1, cell: 3 } });
    expect(parseClientMessage({ t: "avatar", cid: "a", color: "c01" })).toEqual({
      ok: true,
      value: { t: "avatar", cid: "a", color: "c01", emoji: null },
    });
    expect(parseClientMessage({ t: "host:terms", cid: "a", add: ["x"] })).toEqual({
      ok: true,
      value: { t: "host:terms", cid: "a", add: ["x"], disable: [], enable: [] },
    });
  });

  it("reports the failing path", () => {
    const r = parseClientMessage({ t: "mark", cid: "a", round: 1, cell: 99 });
    expect(r).toEqual({ ok: false, path: "cell" });
  });
});

describe("HTTP request schemas", () => {
  const create = {
    host: { name: "Proaktiver Pinguin", color: "c03", emoji: "🐧" },
    settings: { title: "Jour fixe Vertrieb", cardSize: 5, freeCenter: true, maxPlayers: 50 },
    terms: { disabledDefaults: ["d012", "d040"], custom: ["Das ist ein Prio-1-Thema", "Wir sind doch alle ein Team"] },
  };

  it("accepts the documented create example and minimal variants", () => {
    expect(parseCreateRoomRequest(create).ok).toBe(true);
    expect(
      parseCreateRoomRequest({
        host: { name: "Anna" },
        settings: { cardSize: 3, freeCenter: false },
        terms: { disabledDefaults: [], custom: [] },
      }).ok,
    ).toBe(true);
  });

  it("rejects broken create requests", () => {
    expect(parseCreateRoomRequest({ ...create, settings: { ...create.settings, cardSize: 7 } })).toEqual({
      ok: false,
      path: "settings.cardSize",
    });
    expect(parseCreateRoomRequest({ ...create, settings: { ...create.settings, maxPlayers: 500 } }).ok).toBe(false);
    expect(parseCreateRoomRequest({ ...create, terms: { disabledDefaults: [] } }).ok).toBe(false);
    expect(parseCreateRoomRequest({ ...create, host: { name: 42 } }).ok).toBe(false);
    expect(
      parseCreateRoomRequest({ ...create, terms: { disabledDefaults: [], custom: Array(301).fill("x") } }).ok,
    ).toBe(false);
  });

  it("validates join requests", () => {
    expect(parseJoinRequest({ name: "Anna" })).toEqual({ ok: true, value: { name: "Anna" } });
    expect(parseJoinRequest({ name: "Anna", color: "c02", emoji: null }).ok).toBe(true);
    expect(parseJoinRequest({}).ok).toBe(false);
    expect(parseJoinRequest({ name: "x".repeat(201) }).ok).toBe(false);
  });
});

describe("error codes", () => {
  it("contains every code the server uses", () => {
    expect(ERROR_CODES).toEqual(
      expect.arrayContaining([
        "bad_request",
        "too_large",
        "forbidden",
        "not_found",
        "room_full",
        "stale_round",
        "cell_locked",
        "name_taken",
        "pool_too_small",
        "rate_limited",
        "internal",
        "admin_disabled",
      ]),
    );
  });
});
