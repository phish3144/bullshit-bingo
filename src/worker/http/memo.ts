// Tiny per-isolate memo for hot public reads (/api/rooms, /api/leaderboard, /api/config) to spare the singleton
// hall. Only settled values are kept (sharing a pending promise across requests is not allowed in Workers).
// Each isolate has its own copy, so admin changes can take up to the TTL to show everywhere.

export const MEMO_TTL_MS = {
  rooms: 2_000,
  leaderboard: 2_000,
  config: 15_000,
} as const;

export class Memo<T> {
  private value: T | undefined;
  private at = Number.NEGATIVE_INFINITY;

  constructor(readonly ttlMs: number) {}

  /** Cached value if younger than the TTL (`ttlOverride` wins, 0 disables), otherwise `load()`. */
  async get(load: () => Promise<T>, now = Date.now(), ttlOverride?: number): Promise<T> {
    const ttl = ttlOverride ?? this.ttlMs;
    if (ttl > 0 && this.value !== undefined && now - this.at < ttl) return this.value;
    const value = await load();
    this.value = value;
    this.at = Date.now();
    return value;
  }

  clear(): void {
    this.value = undefined;
    this.at = Number.NEGATIVE_INFINITY;
  }
}

/** Optional override for tests/dev: env var READ_MEMO_MS ("0" disables the memo). */
export function memoOverride(env: unknown): number | undefined {
  const raw = (env as { READ_MEMO_MS?: unknown } | undefined)?.READ_MEMO_MS;
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}
