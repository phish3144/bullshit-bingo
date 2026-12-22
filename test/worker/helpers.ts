// Helpers for worker integration tests: HTTP calls through the real worker, WebSocket clients, unique rooms/IPs.
import { env, exports } from "cloudflare:workers";
import type {
  AdminLoginResponse,
  CreateRoomRequest,
  CreateRoomResponse,
  JoinResponse,
  LeaderboardResponse,
  RoomListing,
  RoomListResponse,
} from "../../src/shared/api";
import type { ServerMessage, WelcomeMessage } from "../../src/shared/protocol";

export const ORIGIN = "https://bingo.test";

/** Random private IP so tests never share a rate-limit bucket (also across test files). */
export function randomIp(): string {
  const b = crypto.getRandomValues(new Uint8Array(3));
  return `10.${b[0]}.${b[1]}.${b[2]}`;
}

export async function api(path: string, init: RequestInit & { ip?: string } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", init.ip ?? randomIp());
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return exports.default.fetch(`${ORIGIN}${path}`, { ...init, headers });
}

export function createBody(overrides: Partial<CreateRoomRequest> = {}): CreateRoomRequest {
  return {
    host: { name: "Hanna Host", color: "c01", emoji: "🐧" },
    settings: { title: "Jour fixe", cardSize: 5, freeCenter: true, maxPlayers: 50 },
    terms: { disabledDefaults: [], custom: [] },
    ...overrides,
  };
}

export async function createRoom(overrides: Partial<CreateRoomRequest> = {}, ip?: string): Promise<CreateRoomResponse> {
  const res = await api("/api/rooms", { method: "POST", body: JSON.stringify(createBody(overrides)), ip });
  if (res.status !== 201) throw new Error(`createRoom failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as CreateRoomResponse;
}

export async function join(code: string, name: string, extra: Record<string, unknown> = {}): Promise<JoinResponse> {
  const res = await api(`/api/rooms/${code}/players`, { method: "POST", body: JSON.stringify({ name, ...extra }) });
  if (res.status !== 201) throw new Error(`join failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as JoinResponse;
}

type Msg = ServerMessage | "pong";

export class TestSocket {
  readonly log: Msg[] = [];
  private queue: Msg[] = [];
  private waiters: { pred: (m: Msg) => boolean; resolve: (m: Msg) => void }[] = [];
  closeEvent: { code: number; reason: string } | null = null;
  private closeWaiters: ((e: { code: number; reason: string }) => void)[] = [];

  constructor(readonly ws: WebSocket) {
    ws.addEventListener("message", (e: MessageEvent) => {
      const data = String(e.data);
      const msg: Msg = data === "pong" ? "pong" : (JSON.parse(data) as ServerMessage);
      this.log.push(msg);
      const i = this.waiters.findIndex((w) => w.pred(msg));
      if (i >= 0) {
        const [w] = this.waiters.splice(i, 1);
        w?.resolve(msg);
      } else this.queue.push(msg);
    });
    ws.addEventListener("close", (e: CloseEvent) => {
      this.closeEvent = { code: e.code, reason: e.reason };
      for (const w of this.closeWaiters.splice(0)) w(this.closeEvent);
    });
  }

  static async open(code: string, opts: { ip?: string; origin?: string | null } = {}): Promise<TestSocket> {
    const headers: Record<string, string> = { Upgrade: "websocket" };
    if (opts.origin !== null) headers.Origin = opts.origin ?? ORIGIN;
    const res = await api(`/api/rooms/${code}/ws`, { headers, ip: opts.ip });
    if (res.status !== 101 || !res.webSocket) throw new Error(`upgrade failed: ${res.status} ${await res.text()}`);
    res.webSocket.accept();
    return new TestSocket(res.webSocket);
  }

  send(msg: unknown): void {
    this.ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
  }

  /** Next not-yet-consumed message matching `pred` (waits up to `timeoutMs`). */
  next<T extends ServerMessage["t"]>(
    t: T,
    pred: (m: Extract<ServerMessage, { t: T }>) => boolean = () => true,
    timeoutMs = 3000,
  ) {
    const match = (m: Msg): boolean => m !== "pong" && m.t === t && pred(m as Extract<ServerMessage, { t: T }>);
    const i = this.queue.findIndex(match);
    if (i >= 0) {
      const [m] = this.queue.splice(i, 1);
      return Promise.resolve(m as Extract<ServerMessage, { t: T }>);
    }
    return new Promise<Extract<ServerMessage, { t: T }>>((resolve, reject) => {
      const waiter = { pred: match, resolve: (m: Msg) => resolve(m as Extract<ServerMessage, { t: T }>) };
      this.waiters.push(waiter);
      setTimeout(() => {
        const idx = this.waiters.indexOf(waiter);
        if (idx >= 0) {
          this.waiters.splice(idx, 1);
          reject(
            new Error(
              `timeout waiting for "${t}"; got ${JSON.stringify(this.log.map((m) => (m === "pong" ? m : m.t)))}`,
            ),
          );
        }
      }, timeoutMs);
    });
  }

  nextPong(timeoutMs = 3000): Promise<Msg> {
    const i = this.queue.indexOf("pong");
    if (i >= 0) return Promise.resolve(this.queue.splice(i, 1)[0] as Msg);
    return new Promise((resolve, reject) => {
      const waiter = { pred: (m: Msg) => m === "pong", resolve };
      this.waiters.push(waiter);
      setTimeout(() => reject(new Error("timeout waiting for pong")), timeoutMs);
    });
  }

  /** Resolves with the close code (immediately if already closed). */
  closed(timeoutMs = 3000): Promise<{ code: number; reason: string }> {
    if (this.closeEvent) return Promise.resolve(this.closeEvent);
    return new Promise((resolve, reject) => {
      this.closeWaiters.push(resolve);
      setTimeout(() => reject(new Error("timeout waiting for close")), timeoutMs);
    });
  }

  /** All messages received so far that are not consumed by next(). */
  pending(): Msg[] {
    return [...this.queue];
  }

  clear(): void {
    this.queue = [];
  }

  close(): void {
    try {
      this.ws.close(1000, "bye");
    } catch {
      // ignore
    }
  }
}

/** Opens a socket, sends hello and waits for welcome. */
export async function connect(
  code: string,
  token: string,
  opts: { ip?: string } = {},
): Promise<{ sock: TestSocket; welcome: WelcomeMessage }> {
  const sock = await TestSocket.open(code, opts);
  sock.send({ t: "hello", v: 1, token });
  const welcome = await sock.next("welcome");
  return { sock, welcome };
}

export async function waitFor(cond: () => boolean | Promise<boolean>, timeoutMs = 3000, stepMs = 10): Promise<void> {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timeout");
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

let cidCounter = 0;
export const cid = (): string => `c${++cidCounter}`;

// ---------- hall & admin ----------

/** Same value as the ADMIN_PASSWORD miniflare binding in vitest.config.ts. */
export const ADMIN_PASSWORD = "test-admin-pw";

/** The singleton hall (workerd has no jurisdictions, so the worker uses the plain namespace too). */
export const hall = () => env.HALL.getByName("hall");

export async function adminToken(): Promise<string> {
  const res = await api("/api/admin/login", { method: "POST", body: JSON.stringify({ password: ADMIN_PASSWORD }) });
  if (res.status !== 200) throw new Error(`admin login failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as AdminLoginResponse).token;
}

/** Admin request with a bearer token (logs in once per test file). */
let cachedToken: string | null = null;
export async function adminApi(path: string, init: RequestInit & { ip?: string } = {}): Promise<Response> {
  cachedToken ??= await adminToken();
  const headers = new Headers(init.headers);
  if (!headers.has("Authorization")) headers.set("Authorization", `Bearer ${cachedToken}`);
  return api(`/api/admin${path}`, { ...init, headers });
}

export async function listedRooms(): Promise<RoomListing[]> {
  const res = await api("/api/rooms");
  if (res.status !== 200) throw new Error(`room list failed: ${res.status}`);
  return ((await res.json()) as RoomListResponse).rooms;
}

/** Waits until the directory entry of `code` satisfies `pred` (rooms report to the hall asynchronously). */
export async function waitForListing(
  code: string,
  pred: (l: RoomListing | undefined) => boolean,
  timeoutMs = 3000,
): Promise<RoomListing | undefined> {
  let last: RoomListing | undefined;
  await waitFor(async () => {
    last = (await listedRooms()).find((r) => r.code === code);
    return pred(last);
  }, timeoutMs);
  return last;
}

export async function leaderboard(): Promise<LeaderboardResponse> {
  const res = await api("/api/leaderboard");
  if (res.status !== 200) throw new Error(`leaderboard failed: ${res.status}`);
  return (await res.json()) as LeaderboardResponse;
}

/** Unique player name per test (the leaderboard is shared by all tests of a file). */
export const uniqueName = (base: string): string =>
  `${base} ${Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => String.fromCharCode(97 + (b % 26))).join("")}`;
