// Pure parts of the hall/admin backend: admin request schemas, GlobalDefaults handling, read memo, base64url.
import { describe, expect, it } from "vitest";
import { GLOBAL_DEFAULTS_INITIAL } from "../../src/shared/api";
import {
  parseAdminKick,
  parseAdminLogin,
  parseAdminMerge,
  parseAdminTermCreate,
  parseAdminTermPatch,
  parseGlobalDefaultsPatch,
} from "../../src/shared/protocol.schema";
import { base64url, fromBase64url, randomBytes } from "../../src/shared/random";
import {
  applyDefaultsPatch,
  hoursToMs,
  normalizeDefaults,
  settingsProblemMessage,
} from "../../src/worker/hall/defaults";
import { MEMO_TTL_MS, Memo, memoOverride } from "../../src/worker/http/memo";

describe("admin request schemas", () => {
  it("accepts valid bodies and strips unknown keys", () => {
    expect(parseAdminLogin({ password: "pw", extra: 1 })).toEqual({ ok: true, value: { password: "pw" } });
    expect(parseAdminKick({ playerId: "p_8k2m4x9q1z" }).ok).toBe(true);
    expect(parseAdminTermCreate({ text: "Agentic AI", category: "buzz" }).ok).toBe(true);
    expect(parseAdminTermPatch({}).ok).toBe(true);
    expect(parseAdminTermPatch({ text: "Neu", category: "time", enabled: false }).ok).toBe(true);
    expect(parseGlobalDefaultsPatch({})).toEqual({ ok: true, value: {} });
    expect(parseGlobalDefaultsPatch(GLOBAL_DEFAULTS_INITIAL)).toEqual({ ok: true, value: GLOBAL_DEFAULTS_INITIAL });
    expect(parseAdminMerge({ from: "kevin", into: "kev" }).ok).toBe(true);
  });

  it("rejects malformed bodies with the failing path", () => {
    expect(parseAdminLogin({})).toEqual({ ok: false, path: "password" });
    expect(parseAdminLogin({ password: "x".repeat(257) }).ok).toBe(false);
    expect(parseAdminKick({ playerId: "" }).ok).toBe(false);
    expect(parseAdminTermCreate({ text: "Neu", category: "other" })).toEqual({ ok: false, path: "category" });
    expect(parseAdminTermPatch({ enabled: "yes" }).ok).toBe(false);
    expect(parseAdminMerge({ from: "", into: "x" }).ok).toBe(false);
    const bad: [Record<string, unknown>, string][] = [
      [{ cardSize: 6 }, "cardSize"],
      [{ freeCenter: 1 }, "freeCenter"],
      [{ maxPlayers: 1 }, "maxPlayers"],
      [{ maxPlayers: 101 }, "maxPlayers"],
      [{ maxPlayers: 2.5 }, "maxPlayers"],
      [{ roomTtlHours: 0 }, "roomTtlHours"],
      [{ roomTtlHours: 169 }, "roomTtlHours"],
      [{ minPlayersForLeaderboard: 0 }, "minPlayersForLeaderboard"],
      [{ minPlayersForLeaderboard: 11 }, "minPlayersForLeaderboard"],
    ];
    for (const [body, path] of bad) expect(parseGlobalDefaultsPatch(body)).toEqual({ ok: false, path });
    expect(parseGlobalDefaultsPatch({ maxPlayers: 2, roomTtlHours: 168, minPlayersForLeaderboard: 10 }).ok).toBe(true);
  });
});

describe("GlobalDefaults", () => {
  it("falls back to the initial values for missing or invalid stored fields", () => {
    expect(normalizeDefaults(null)).toEqual(GLOBAL_DEFAULTS_INITIAL);
    expect(normalizeDefaults({ cardSize: 3, maxPlayers: 500, roomTtlHours: "x", freeCenter: false })).toEqual({
      ...GLOBAL_DEFAULTS_INITIAL,
      cardSize: 3,
      freeCenter: false,
    });
  });

  it("applies partial patches", () => {
    const next = applyDefaultsPatch(GLOBAL_DEFAULTS_INITIAL, { roomTtlHours: 2, maxPlayers: undefined });
    expect(next).toEqual({ ...GLOBAL_DEFAULTS_INITIAL, roomTtlHours: 2 });
    expect(hoursToMs(2)).toBe(7_200_000);
  });

  it("has a German message per field", () => {
    expect(settingsProblemMessage("roomTtlHours")).toBe(
      "Die Aufbewahrung muss eine ganze Zahl von 1 bis 168 Stunden sein.",
    );
    expect(settingsProblemMessage("")).toBe("Ungültige Einstellungen.");
  });
});

describe("read memo", () => {
  it("serves the cached value within the TTL and reloads after it", async () => {
    const memo = new Memo<number>(1000);
    let loads = 0;
    const load = async () => ++loads;
    expect(await memo.get(load, 0)).toBe(1);
    expect(await memo.get(load, 999)).toBe(1);
    expect(await memo.get(load, Date.now() + 1000)).toBe(2);
    memo.clear();
    expect(await memo.get(load)).toBe(3);
    expect(await memo.get(load, Date.now(), 0)).toBe(4); // override 0 disables
  });

  it("does not cache failures", async () => {
    const memo = new Memo<string>(10_000);
    await expect(memo.get(() => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await memo.get(async () => "ok")).toBe("ok");
  });

  it("reads the READ_MEMO_MS override", () => {
    expect(memoOverride({})).toBeUndefined();
    expect(memoOverride({ READ_MEMO_MS: "0" })).toBe(0);
    expect(memoOverride({ READ_MEMO_MS: "nope" })).toBeUndefined();
    expect(MEMO_TTL_MS).toEqual({ rooms: 2000, leaderboard: 2000, config: 15000 });
  });
});

describe("base64url", () => {
  it("round-trips and rejects malformed input", () => {
    for (const n of [0, 1, 2, 3, 31, 32, 33]) {
      const bytes = randomBytes(n);
      expect(fromBase64url(base64url(bytes))).toEqual(bytes);
    }
    expect(fromBase64url("a+b/")).toBeNull();
    expect(fromBase64url("abcde")).toBeNull();
  });
});
