// One Durable Object per room (SQLite backend, WebSocket Hibernation API). Thin shell around RoomEngine.
// HTTP actions are RPC methods on the stub; the WebSocket upgrade arrives via stub.fetch(request).
import { DurableObject } from "cloudflare:workers";
import type { JoinRequest, JoinResponse, RoomInfoResponse } from "../shared/api";
import { HEARTBEAT_PING, HEARTBEAT_PONG } from "../shared/protocol";
import { type CreateRoomInput, type CreateRoomOutput, RoomEngine, type RpcResult } from "./room/engine";

export type { CreateRoomInput, CreateRoomOutput, RpcResult };

export class RoomDO extends DurableObject<Env> {
  readonly engine: RoomEngine;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Heartbeat answered by the runtime without waking the object. No schema setup here (see createRoom).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG));
    this.engine = new RoomEngine(ctx);
  }

  /** Creates the room. `{ ok: false, error: "conflict" }` if the code is taken. */
  createRoom(input: CreateRoomInput): Promise<RpcResult<CreateRoomOutput>> {
    return this.engine.createRoom(input);
  }

  /** Lobby preview; null if the room does not exist. Never writes. */
  getInfo(): RoomInfoResponse | null {
    return this.engine.getInfo();
  }

  addPlayer(input: JoinRequest): Promise<RpcResult<JoinResponse>> {
    return this.engine.addPlayer(input);
  }

  /** WebSocket upgrade (404 if the room does not exist). */
  override fetch(request: Request): Promise<Response> {
    return this.engine.acceptSocket(request);
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    return this.engine.onMessage(ws, message);
  }

  override webSocketClose(ws: WebSocket, _code: number, _reason: string, _wasClean: boolean): Promise<void> {
    return this.engine.onClose(ws);
  }

  override webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    return this.engine.onClose(ws);
  }

  override alarm(): Promise<void> {
    return this.engine.onAlarm();
  }
}
