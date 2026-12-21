// WebSocket attachments (survive hibernation, max 16 KB) and outgoing message queue.
import type { PlayerId } from "../../shared/model";
import type { ServerMessage } from "../../shared/protocol";

export interface SocketAttachment {
  connId: string;
  playerId: PlayerId | null;
  role: "pending" | "player" | "spectator";
  since: number; // epoch ms of the upgrade
  seenAt?: number; // last client message (updated at most every SEEN_UPDATE_MS); pongs are tracked by the runtime
}

export function getAttachment(ws: WebSocket): SocketAttachment {
  const att = ws.deserializeAttachment() as SocketAttachment | null;
  return att ?? { connId: "unknown", playerId: null, role: "pending", since: 0 };
}

export function setAttachment(ws: WebSocket, att: SocketAttachment): void {
  ws.serializeAttachment(att);
}

export function isOpen(ws: WebSocket): boolean {
  return ws.readyState === WebSocket.OPEN;
}

export function sendJson(ws: WebSocket, msg: ServerMessage): void {
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // socket already gone; webSocketClose/Error will handle presence
  }
}

export function closeSocket(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason);
  } catch {
    // already closed
  }
}

/**
 * Messages produced while handling one event. They are only delivered after the SQLite transaction committed,
 * so a rolled-back handler never leaks a broadcast.
 */
export type Outgoing =
  | { kind: "all"; msg: ServerMessage; except?: WebSocket } // every authenticated socket
  | { kind: "each"; build: (playerId: PlayerId) => ServerMessage } // per authenticated socket (own card etc.)
  | { kind: "ws"; ws: WebSocket; msg: ServerMessage | (() => ServerMessage) }
  | { kind: "close"; ws: WebSocket; code: number; reason: string }
  | { kind: "closePlayer"; playerId: PlayerId; code: number; reason: string };

export class Outbox {
  readonly items: Outgoing[] = [];
  /** Set by handlers that delete the room after delivering everything. */
  destroy: { code: number; reason: string } | null = null;
  /** Socket excluded from this outbox's broadcasts (a socket that gets a fresh `welcome` instead). */
  skip: WebSocket | null = null;

  all(msg: ServerMessage, except?: WebSocket): void {
    this.items.push({ kind: "all", msg, except });
  }
  each(build: (playerId: PlayerId) => ServerMessage): void {
    this.items.push({ kind: "each", build });
  }
  to(ws: WebSocket, msg: ServerMessage | (() => ServerMessage)): void {
    this.items.push({ kind: "ws", ws, msg });
  }
  /** Delivered before everything else queued so far and later (e.g. `welcome`). */
  first(ws: WebSocket, msg: () => ServerMessage): void {
    this.items.unshift({ kind: "ws", ws, msg });
  }
  close(ws: WebSocket, code: number, reason: string): void {
    this.items.push({ kind: "close", ws, code, reason });
  }
  closePlayer(playerId: PlayerId, code: number, reason: string): void {
    this.items.push({ kind: "closePlayer", playerId, code, reason });
  }
}
