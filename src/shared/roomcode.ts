// Room codes: 8 characters from an alphabet without look-alikes (no 0 O 1 I L). See docs/PLAN.md §3.2.

export const ROOM_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const ROOM_CODE_LENGTH = 8;

/** Random code via crypto.getRandomValues with rejection sampling (no modulo bias). */
export function generateRoomCode(): string {
  const n = ROOM_CODE_ALPHABET.length; // 31
  const limit = 256 - (256 % n);
  let out = "";
  while (out.length < ROOM_CODE_LENGTH) {
    const buf = new Uint8Array(16);
    crypto.getRandomValues(buf);
    for (const b of buf) {
      if (b < limit && out.length < ROOM_CODE_LENGTH) out += ROOM_CODE_ALPHABET[b % n];
    }
  }
  return out;
}

/** Lenient parse: uppercases, strips spaces/dashes. Returns the canonical code or null if invalid. */
export function parseRoomCode(input: string): string | null {
  const s = input.toUpperCase().replace(/[\s-]/g, "");
  if (s.length !== ROOM_CODE_LENGTH) return null;
  for (const ch of s) if (!ROOM_CODE_ALPHABET.includes(ch)) return null;
  return s;
}

/** Display form "K7MQ-4XZP". */
export function formatRoomCode(code: string): string {
  return code.length === ROOM_CODE_LENGTH ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}
