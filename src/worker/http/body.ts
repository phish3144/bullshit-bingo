// JSON request bodies: size limit, parse errors and schema errors as German ApiErrors.
import type { Context } from "hono";
import { apiError } from "./respond";

/** Max accepted JSON body for POST/PUT/PATCH requests (100 custom terms à 48 chars fit easily). */
export const MAX_BODY_BYTES = 32 * 1024;

export async function readJson(c: Context): Promise<{ ok: true; body: unknown } | { ok: false; res: Response }> {
  const length = Number(c.req.header("Content-Length") ?? "0");
  if (length > MAX_BODY_BYTES) return { ok: false, res: apiError(c, "too_large", "Die Anfrage ist zu groß.") };
  const text = await c.req.text();
  if (text.length > MAX_BODY_BYTES) return { ok: false, res: apiError(c, "too_large", "Die Anfrage ist zu groß.") };
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false, res: apiError(c, "bad_request", "Ungültiges JSON.") };
  }
}

export function invalid(c: Context, path: string): Response {
  return apiError(c, "bad_request", path ? `Ungültige Anfrage (${path}).` : "Ungültige Anfrage.");
}
