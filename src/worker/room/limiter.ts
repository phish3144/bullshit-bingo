// Per-socket token buckets (docs/PLAN.md §5.7). In-memory only: reset after hibernation, which only happens
// after inactivity anyway.
import type { ClientMessageType } from "../../shared/protocol";

class Bucket {
  private tokens: number;
  private last: number;
  constructor(
    private readonly capacity: number,
    private readonly perMs: number,
    now: number,
  ) {
    this.tokens = capacity;
    this.last = now;
  }
  take(now: number): boolean {
    this.tokens = Math.min(this.capacity, this.tokens + (now - this.last) * this.perMs);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

type Category = "mark" | "rename" | "avatar" | "host";

/** Limits: all messages 10/s (burst 20); mark/unmark 5/s; rename 3/min; avatar 2/s; host:* 2/s. */
const CATEGORY_LIMITS: Record<Category, { capacity: number; perSecond: number }> = {
  mark: { capacity: 5, perSecond: 5 },
  rename: { capacity: 3, perSecond: 3 / 60 },
  avatar: { capacity: 4, perSecond: 2 },
  host: { capacity: 3, perSecond: 2 },
};
const GLOBAL = { capacity: 20, perSecond: 10 };
export const VIOLATION_WINDOW_MS = 60_000;
export const MAX_VIOLATIONS = 3;

function categoryOf(t: ClientMessageType): Category | null {
  if (t === "mark" || t === "unmark") return "mark";
  if (t === "rename") return "rename";
  if (t === "avatar") return "avatar";
  if (t.startsWith("host:")) return "host";
  return null;
}

interface SocketState {
  global: Bucket;
  categories: Partial<Record<Category, Bucket>>;
  violations: number[];
}

export class SocketLimiter {
  private readonly sockets = new Map<string, SocketState>();

  private state(connId: string, now: number): SocketState {
    let s = this.sockets.get(connId);
    if (!s) {
      s = { global: new Bucket(GLOBAL.capacity, GLOBAL.perSecond / 1000, now), categories: {}, violations: [] };
      this.sockets.set(connId, s);
    }
    return s;
  }

  /** Counts every incoming frame. */
  takeGlobal(connId: string, now: number): boolean {
    return this.state(connId, now).global.take(now);
  }

  /** Message-type specific bucket. */
  takeFor(connId: string, type: ClientMessageType, now: number): boolean {
    const cat = categoryOf(type);
    if (!cat) return true;
    const s = this.state(connId, now);
    let b = s.categories[cat];
    if (!b) {
      const l = CATEGORY_LIMITS[cat];
      b = new Bucket(l.capacity, l.perSecond / 1000, now);
      s.categories[cat] = b;
    }
    return b.take(now);
  }

  /** Records a violation; returns true if the socket should be closed (4008). */
  violation(connId: string, now: number): boolean {
    const s = this.state(connId, now);
    s.violations = s.violations.filter((t) => now - t < VIOLATION_WINDOW_MS);
    s.violations.push(now);
    return s.violations.length >= MAX_VIOLATIONS;
  }

  forget(connId: string): void {
    this.sockets.delete(connId);
  }

  clear(): void {
    this.sockets.clear();
  }
}
