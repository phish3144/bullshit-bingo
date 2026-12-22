// Randomness helpers. Everything security- or fairness-relevant uses crypto.getRandomValues, never Math.random.
// The seeded PRNG (sfc32) is used for reproducible card shuffles; its 128-bit seed comes from crypto.

/** Crockford base32 in lower case (no i, l, o, u). 32 symbols → no modulo bias with `& 31`. */
const BASE32 = "0123456789abcdefghjkmnpqrstvwxyz";

export function randomBytes(n: number): Uint8Array {
  const buf = new Uint8Array(n);
  crypto.getRandomValues(buf);
  return buf;
}

/** Random lower-case base32 string of `length` characters (5 bits each). */
export function randomBase32(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (const b of bytes) out += BASE32[b & 31];
  return out;
}

export function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Inverse of base64url(); null for malformed input. */
export function fromBase64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return null;
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

// ---------- Seeded PRNG ----------

/** 128-bit seed as four unsigned 32-bit words. */
export type Seed = Uint32Array;

export function randomSeed(): Seed {
  const seed = new Uint32Array(4);
  crypto.getRandomValues(seed);
  return seed;
}

export function seedToHex(seed: Seed): string {
  let out = "";
  for (const w of seed) out += (w >>> 0).toString(16).padStart(8, "0");
  return out;
}

export function seedFromHex(hex: string): Seed {
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error("invalid seed");
  const seed = new Uint32Array(4);
  for (let i = 0; i < 4; i++) seed[i] = Number.parseInt(hex.slice(i * 8, i * 8 + 8), 16) >>> 0;
  return seed;
}

/**
 * sfc32 ("Small Fast Counting") PRNG by Chris Doty-Humphrey. Returns uint32 values.
 * The first outputs are discarded to mix seeds that differ only in a few bits.
 */
export function sfc32(seed: ArrayLike<number>): () => number {
  let a = (seed[0] ?? 0) >>> 0;
  let b = (seed[1] ?? 0) >>> 0;
  let c = (seed[2] ?? 0) >>> 0;
  let d = (seed[3] ?? 0) >>> 0;
  const next = (): number => {
    const t = (((a + b) >>> 0) + d) >>> 0;
    d = (d + 1) >>> 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) >>> 0;
    c = ((c << 21) | (c >>> 11)) >>> 0;
    c = (c + t) >>> 0;
    return t;
  };
  for (let i = 0; i < 15; i++) next();
  return next;
}

/** Unbiased integer in [0, n) from a uint32 generator (rejection sampling). */
export function randomBelow(next: () => number, n: number): number {
  if (!Number.isInteger(n) || n <= 0 || n > 2 ** 32) throw new RangeError("n out of range");
  const limit = 2 ** 32 - (2 ** 32 % n);
  for (;;) {
    const x = next();
    if (x < limit) return x % n;
  }
}
