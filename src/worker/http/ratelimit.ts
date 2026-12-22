// Per-IP limits via the Workers Rate Limiting binding (docs/PLAN.md §5.7).
//
// - Key: CF-Connecting-IP (never stored). Missing header → key "unknown" (shared bucket).
// - Fallback: if the binding is missing or throws, the request is allowed (fail open) and a warning is logged once.
//   The per-socket token buckets in the RoomDO still apply.
// - Loopback addresses (127.0.0.0/8, ::1) are not limited: Cloudflare never sends them in production, but local
//   dev/E2E (all browsers on one machine) would otherwise hit the limits.
import type { MiddlewareHandler } from "hono";
import { apiError } from "./respond";

export type RateLimitBinding = "RL_CREATE" | "RL_JOIN" | "RL_WS" | "RL_ADMIN" | "RL_READ";

let warned = false;
function warnOnce(msg: string, err?: unknown): void {
  if (warned) return;
  warned = true;
  console.warn(`[ratelimit] ${msg} – requests are not limited`, err ?? "");
}

export function isLoopback(ip: string): boolean {
  return ip === "::1" || ip.startsWith("127.") || ip === "::ffff:127.0.0.1" || ip === "localhost";
}

export function clientIp(req: Request): string {
  return req.headers.get("CF-Connecting-IP")?.trim() || "unknown";
}

export function rateLimit(name: RateLimitBinding): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    const ip = clientIp(c.req.raw);
    if (!isLoopback(ip)) {
      const binding = (c.env as Partial<Record<RateLimitBinding, RateLimit>>)[name];
      if (!binding || typeof binding.limit !== "function") {
        warnOnce(`binding ${name} unavailable`);
      } else {
        try {
          const { success } = await binding.limit({ key: ip });
          if (!success) {
            c.header("Retry-After", "60");
            return apiError(c, "rate_limited");
          }
        } catch (err) {
          warnOnce(`binding ${name} failed`, err);
        }
      }
    }
    await next();
  };
}
