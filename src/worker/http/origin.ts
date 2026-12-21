// Cross-site WebSocket hijacking protection for the upgrade request.
// Allowed: no Origin header (non-browser clients; browsers always send it on WebSocket upgrades),
// the request's own host, and every origin listed in ALLOWED_ORIGINS (comma-separated).

export function parseAllowedOrigins(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .flatMap((s) => {
      try {
        return [new URL(s).origin];
      } catch {
        return [];
      }
    });
}

export function isOriginAllowed(req: Request, allowedOrigins: string | undefined): boolean {
  const origin = req.headers.get("Origin");
  if (origin === null) return true;
  let o: URL;
  try {
    o = new URL(origin);
  } catch {
    return false;
  }
  if (o.host === new URL(req.url).host) return true;
  return parseAllowedOrigins(allowedOrigins).includes(o.origin);
}
