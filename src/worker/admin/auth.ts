// Admin authentication: one shared password (Cloudflare secret ADMIN_PASSWORD), stateless signed tokens.
//
// - No secret (unset or empty) → the admin area is disabled (HTTP 503 admin_disabled).
// - Login compares SHA-256(input) with SHA-256(secret) via crypto.subtle.timingSafeEqual (equal lengths always).
// - Token: "v1.<expiresAtMs>.<base64url HMAC-SHA256(key, "v1.<expiresAtMs>")>", valid for 12 h. The HMAC key is
//   derived from the password, so changing the password invalidates all tokens. Tokens cannot be revoked otherwise.
import { base64url, fromBase64url } from "../../shared/random";

export const ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const VERSION = "v1";
/** Tolerated clock skew between isolates for the expiry upper bound. */
const MAX_SKEW_MS = 60_000;

const encoder = new TextEncoder();

export function adminSecret(env: unknown): string | null {
  const secret = (env as { ADMIN_PASSWORD?: unknown } | undefined)?.ADMIN_PASSWORD;
  return typeof secret === "string" && secret.length > 0 ? secret : null;
}

async function sha256(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(s)));
}

/** Constant-time password check (both sides hashed first, so lengths never differ). */
export async function passwordMatches(input: string, secret: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(input), sha256(secret)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

async function signingKey(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest("SHA-256", encoder.encode(`bsb-admin-token\u0000${secret}`));
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function issueAdminToken(secret: string, now = Date.now()): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = now + ADMIN_TOKEN_TTL_MS;
  const payload = `${VERSION}.${expiresAt}`;
  const mac = await crypto.subtle.sign("HMAC", await signingKey(secret), encoder.encode(payload));
  return { token: `${payload}.${base64url(new Uint8Array(mac))}`, expiresAt };
}

export type TokenCheck = "ok" | "invalid" | "expired";

export async function checkAdminToken(token: string, secret: string, now = Date.now()): Promise<TokenCheck> {
  const parts = token.split(".");
  const [version, exp, sig] = parts;
  if (parts.length !== 3 || version !== VERSION || !exp || !sig || !/^\d{1,15}$/.test(exp)) return "invalid";
  const mac = fromBase64url(sig);
  if (mac?.length !== 32) return "invalid";
  const valid = await crypto.subtle.verify("HMAC", await signingKey(secret), mac, encoder.encode(`${version}.${exp}`));
  if (!valid) return "invalid";
  const expiresAt = Number(exp);
  if (expiresAt <= now) return "expired";
  if (expiresAt > now + ADMIN_TOKEN_TTL_MS + MAX_SKEW_MS) return "invalid";
  return "ok";
}

/** Token from an `Authorization: Bearer <token>` header, or null. */
export function bearerToken(header: string | undefined | null): string | null {
  const m = /^Bearer\s+(\S{1,512})\s*$/i.exec(header ?? "");
  return m?.[1] ?? null;
}
