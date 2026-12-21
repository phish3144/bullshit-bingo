import { DurableObject } from "cloudflare:workers";

export class RoomDO extends DurableObject<Env> {
  async ping(): Promise<string> {
    return "pong";
  }
}
