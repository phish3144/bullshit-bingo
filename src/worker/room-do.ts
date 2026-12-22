// One Durable Object per room (SQLite backend, WebSocket Hibernation API). Thin shell around RoomEngine.
// HTTP actions are RPC methods on the stub; the WebSocket upgrade arrives via stub.fetch(request).
// Directory/leaderboard changes are reported to the hall (HallDO) fire-and-forget.
import { DurableObject } from "cloudflare:workers";
import type { AdminRoomResponse, JoinRequest, JoinResponse, RoomInfoResponse } from "../shared/api";
import type { PlayerId } from "../shared/model";
import { HEARTBEAT_PING, HEARTBEAT_PONG } from "../shared/protocol";
import type { HallReporter } from "./hall/types";
import type { HallDO } from "./hall-do";
import { type CreateRoomInput, type CreateRoomOutput, RoomEngine, type RpcResult } from "./room/engine";
import { hallStub } from "./stubs";

export type { CreateRoomInput, CreateRoomOutput, RpcResult };

export class RoomDO extends DurableObject<Env> {
  readonly engine: RoomEngine;
  /** One stub for all reports: calls on the same stub are delivered in order (E-order). Reset after a failure. */
  private hall: DurableObjectStub<HallDO> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Heartbeat answered by the runtime without waking the object. No schema setup here (see createRoom).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG));
    const reporter: HallReporter = {
      upsertRoom: (listing) => this.toHall("upsertRoom", (h) => h.upsertRoom(listing)),
      removeRoom: (code) => this.toHall("removeRoom", (h) => h.removeRoom(code)),
      reportBingo: (report) => this.toHall("reportBingo", (h) => h.reportBingo(report)),
    };
    this.engine = new RoomEngine(ctx, reporter);
  }

  /** Fire-and-forget RPC to the hall: never awaited by room processing, errors are only logged. */
  private toHall(what: string, call: (hall: DurableObjectStub<HallDO>) => PromiseLike<unknown>): void {
    let pending: Promise<unknown>;
    try {
      this.hall ??= hallStub(this.env);
      pending = Promise.resolve(call(this.hall));
    } catch (err) {
      pending = Promise.reject(err);
    }
    this.ctx.waitUntil(
      pending.then(
        () => undefined,
        (err) => {
          this.hall = null;
          console.error(`[hall] ${what} failed`, err);
        },
      ),
    );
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

  // ---------- admin (token checked by the worker) ----------

  /** Room listing + active players; null if the room does not exist. Never writes. */
  adminInfo(): AdminRoomResponse | null {
    return this.engine.adminInfo();
  }

  adminKick(playerId: PlayerId): Promise<RpcResult<null>> {
    return this.engine.adminKick(playerId);
  }

  /** Closes and deletes the room (sockets get 4004). False if it does not exist. */
  adminClose(): Promise<boolean> {
    return this.engine.adminClose();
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
