// Identifiers and secrets. Tokens: 32 random bytes, base64url; only their SHA-256 is stored.
import { base64url, randomBase32, randomBytes, toHex } from "../shared/random";

export const newToken = (): string => base64url(randomBytes(32));
export const newPlayerId = (): string => `p_${randomBase32(10)}`;
export const newTermId = (): string => `c_${randomBase32(6)}`;
export const newConnId = (): string => randomBase32(12);

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return toHex(new Uint8Array(digest));
}
