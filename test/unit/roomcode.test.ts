import { describe, expect, it } from "vitest";
import {
  formatRoomCode,
  generateRoomCode,
  parseRoomCode,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
} from "../../src/shared/roomcode";

describe("room codes", () => {
  it("uses a 31-character alphabet without look-alikes", () => {
    expect(ROOM_CODE_ALPHABET).toHaveLength(31);
    for (const ch of "0O1IL") expect(ROOM_CODE_ALPHABET).not.toContain(ch);
    expect(new Set(ROOM_CODE_ALPHABET).size).toBe(31);
  });

  it("generates 8 characters from the alphabet, roughly uniformly", () => {
    const counts = new Map<string, number>();
    const codes = new Set<string>();
    for (let i = 0; i < 5000; i++) {
      const code = generateRoomCode();
      expect(code).toHaveLength(ROOM_CODE_LENGTH);
      codes.add(code);
      for (const ch of code) {
        expect(ROOM_CODE_ALPHABET).toContain(ch);
        counts.set(ch, (counts.get(ch) ?? 0) + 1);
      }
    }
    expect(codes.size).toBe(5000);
    const expected = (5000 * 8) / 31;
    const chi2 = [...ROOM_CODE_ALPHABET].reduce((s, ch) => s + ((counts.get(ch) ?? 0) - expected) ** 2 / expected, 0);
    expect(chi2).toBeLessThan(70); // 30 df, p = 0.0001 ≈ 64
  });

  it("parses leniently", () => {
    expect(parseRoomCode("k7mq 4xzp")).toBe("K7MQ4XZP");
    expect(parseRoomCode("K7MQ-4XZP")).toBe("K7MQ4XZP");
    expect(parseRoomCode(" k7mq-4xzp ")).toBe("K7MQ4XZP");
  });

  it("rejects O, 0, I, 1, L and wrong lengths", () => {
    for (const bad of ["K7MQ4XZO", "K7MQ4XZ0", "K7MQ4XZI", "K7MQ4XZ1", "K7MQ4XZL", "K7MQ4XZ", "K7MQ4XZPP", ""]) {
      expect(parseRoomCode(bad)).toBeNull();
    }
  });

  it("formats as XXXX-XXXX", () => {
    expect(formatRoomCode("K7MQ4XZP")).toBe("K7MQ-4XZP");
  });
});
