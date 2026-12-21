// WebSocket client for one room: hello/welcome, heartbeat, reconnect with backoff.
// See docs/PLAN.md §3.3 (reconnect table) and §5.3 (protocol). Sequence handling lives in the store.
import {
  CLOSE_CODES,
  type ClientMessage,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_PING,
  HEARTBEAT_PONG,
  HEARTBEAT_TIMEOUT_MS,
  PROTOCOL_VERSION,
  type ServerMessage,
} from "../../shared/protocol";
import { transport } from "./transport";

export type SocketStatus = "connecting" | "online" | "reconnecting" | "offline" | "stopped";
export type TerminalReason = "token" | "kicked" | "gone" | "version" | "replaced";

export interface StatusInfo {
  attempt: number;
  retryAt: number | null; // epoch ms of the next attempt
}

export interface RoomSocketHandlers {
  onMessage(msg: ServerMessage): void;
  onStatus(status: SocketStatus, info: StatusInfo): void;
  onTerminal(reason: TerminalReason): void;
  /** Called after connects that never opened: does the room still exist? */
  checkRoom?(): Promise<"ok" | "gone" | "unknown">;
}

const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 10_000;
const JITTER = 0.3;

export function backoffDelay(attempt: number, rand: () => number = Math.random): number {
  const base = Math.min(BACKOFF_BASE_MS * 2 ** attempt, BACKOFF_MAX_MS);
  return Math.round(base * (1 - JITTER + rand() * 2 * JITTER));
}

const TERMINAL: Record<number, TerminalReason> = {
  [CLOSE_CODES.TOKEN_INVALID]: "token",
  [CLOSE_CODES.KICKED]: "kicked",
  [CLOSE_CODES.ROOM_GONE]: "gone",
  [CLOSE_CODES.VERSION]: "version",
  [CLOSE_CODES.REPLACED]: "replaced",
};

export class RoomSocket {
  private ws: WebSocket | null = null;
  private ready = false; // welcome received on the current socket
  private attempt = 0;
  private failuresWithoutOpen = 0;
  private everOnline = false;
  private stopped = true;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private pongTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly code: string,
    private readonly token: string,
    private readonly h: RoomSocketHandlers,
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("online", this.onOnline);
    window.addEventListener("offline", this.onOffline);
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("online", this.onOnline);
    window.removeEventListener("offline", this.onOffline);
    clearTimeout(this.retryTimer);
    this.dropSocket();
  }

  /** Sends a message once the socket is authenticated. Returns false if not possible right now. */
  send(msg: ClientMessage): boolean {
    const ws = this.ws;
    if (!ws || !this.ready || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }

  /** For the "Verbindung unterbrochen" banner's retry button and for focus/online events. */
  reconnectNow(): void {
    if (this.stopped || this.ws) return;
    clearTimeout(this.retryTimer);
    this.connect();
  }

  /** Dev/testing aid: simulate a dropped connection. */
  simulateDrop(): void {
    if (!this.ws) return;
    this.dropSocket();
    this.afterClose(1006, true);
  }

  // ---------- internals ----------

  private url(): string {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${location.host}/api/rooms/${encodeURIComponent(this.code)}/ws`;
  }

  private status(s: SocketStatus, retryAt: number | null = null): void {
    this.h.onStatus(s, { attempt: this.attempt, retryAt });
  }

  private connect(): void {
    clearTimeout(this.retryTimer);
    if (this.stopped) return;
    if (!navigator.onLine) {
      this.status("offline");
      return;
    }
    let ws: WebSocket;
    try {
      ws = new transport.WebSocket(this.url());
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    this.ready = false;
    let opened = false;
    this.status(this.everOnline ? "reconnecting" : "connecting");

    ws.onopen = () => {
      if (this.ws !== ws) return;
      opened = true;
      this.failuresWithoutOpen = 0;
      ws.send(JSON.stringify({ t: "hello", v: PROTOCOL_VERSION, token: this.token } satisfies ClientMessage));
      this.startHeartbeat();
    };
    ws.onmessage = (e: MessageEvent) => {
      if (this.ws !== ws || typeof e.data !== "string") return;
      if (e.data === HEARTBEAT_PONG) {
        clearTimeout(this.pongTimer);
        this.pongTimer = undefined;
        return;
      }
      let msg: ServerMessage;
      try {
        msg = JSON.parse(e.data) as ServerMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object" || typeof (msg as { t?: unknown }).t !== "string") return;
      if (msg.t === "welcome") {
        this.ready = true;
        this.attempt = 0;
        this.everOnline = true;
        this.status("online");
      }
      this.h.onMessage(msg);
    };
    ws.onclose = (e: CloseEvent) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.ready = false;
      this.stopHeartbeat();
      this.afterClose(e.code, opened);
    };
    ws.onerror = () => {
      // a close event follows
    };
  }

  private afterClose(code: number, opened: boolean): void {
    if (this.stopped) return;
    const terminal = TERMINAL[code];
    if (terminal) {
      this.stopped = true;
      clearTimeout(this.retryTimer);
      this.status("stopped");
      this.h.onTerminal(terminal);
      return;
    }
    if (!navigator.onLine) {
      this.status("offline");
      return;
    }
    if (!opened) {
      this.failuresWithoutOpen++;
      // The upgrade answers 404 for deleted rooms, which the browser only reports as 1006.
      if (this.failuresWithoutOpen % 3 === 1 && this.h.checkRoom) {
        void this.h.checkRoom().then((r) => {
          if (r === "gone" && !this.stopped) {
            this.stopped = true;
            clearTimeout(this.retryTimer);
            this.status("stopped");
            this.h.onTerminal("gone");
          }
        });
      }
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    const delay = backoffDelay(this.attempt);
    this.attempt++;
    this.status("reconnecting", Date.now() + delay);
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  private dropSocket(): void {
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    this.stopHeartbeat();
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try {
        ws.close(1000);
      } catch {
        // ignore
      }
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.pingTimer = setInterval(() => this.ping(), HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    clearInterval(this.pingTimer);
    clearTimeout(this.pongTimer);
    this.pingTimer = undefined;
    this.pongTimer = undefined;
  }

  private ping(): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(HEARTBEAT_PING);
    } catch {
      return;
    }
    if (this.pongTimer) return;
    this.pongTimer = setTimeout(() => {
      // No pong within 10 s → the connection is dead (NAT timeout, phone asleep).
      this.pongTimer = undefined;
      if (this.ws !== ws) return;
      this.dropSocket();
      this.afterClose(1006, true);
    }, HEARTBEAT_TIMEOUT_MS);
  }

  private onVisibility = (): void => {
    if (document.visibilityState !== "visible" || this.stopped) return;
    if (this.ws)
      this.ping(); // verify a possibly silently dead socket right away
    else this.reconnectNow();
  };

  private onOnline = (): void => {
    if (this.stopped) return;
    this.attempt = 0;
    this.reconnectNow();
  };

  private onOffline = (): void => {
    if (this.stopped) return;
    clearTimeout(this.retryTimer);
    this.dropSocket();
    this.status("offline");
  };
}
