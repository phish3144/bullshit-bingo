// Addressing room Durable Objects: env.ROOMS[.jurisdiction(ROOM_JURISDICTION)].getByName(code).
import type { RoomDO } from "./room-do";

let warnedLocal = false;

/**
 * Namespace for rooms. Uses the jurisdiction from the ROOM_JURISDICTION var ("eu" in wrangler.jsonc).
 * workerd (vite dev, vitest) throws "Jurisdiction restrictions are not implemented in workerd." – only for exactly
 * that error the plain namespace is used, so production never silently switches namespaces.
 */
export function roomNamespace(env: Env): DurableObjectNamespace<RoomDO> {
  const jurisdiction = String((env as { ROOM_JURISDICTION?: string }).ROOM_JURISDICTION ?? "").trim();
  if (!jurisdiction) return env.ROOMS;
  try {
    return env.ROOMS.jurisdiction(jurisdiction as DurableObjectJurisdiction);
  } catch (err) {
    if (/not implemented in workerd/i.test(String(err))) {
      if (!warnedLocal) {
        warnedLocal = true;
        console.warn(`[rooms] jurisdiction "${jurisdiction}" not supported locally – using the default namespace`);
      }
      return env.ROOMS;
    }
    throw err;
  }
}

export function roomStub(env: Env, code: string): DurableObjectStub<RoomDO> {
  return roomNamespace(env).getByName(code);
}
