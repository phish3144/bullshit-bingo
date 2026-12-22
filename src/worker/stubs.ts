// Addressing Durable Objects: env.<NS>[.jurisdiction(ROOM_JURISDICTION)].getByName(name).
// Rooms: one object per room code. Hall: one singleton object named "hall" (directory, leaderboard, global config).
import type { HallDO } from "./hall-do";
import type { RoomDO } from "./room-do";

export const HALL_NAME = "hall";

const warnedLocal = new Set<string>();

/**
 * Namespace in the jurisdiction from the ROOM_JURISDICTION var ("eu" in wrangler.jsonc), used for rooms and the hall.
 * workerd (vite dev, vitest) throws "Jurisdiction restrictions are not implemented in workerd." – only for exactly
 * that error the plain namespace is used, so production never silently switches namespaces.
 */
export function inJurisdiction<T extends Rpc.DurableObjectBranded | undefined>(
  env: Env,
  ns: DurableObjectNamespace<T>,
  label: string,
): DurableObjectNamespace<T> {
  const jurisdiction = String((env as { ROOM_JURISDICTION?: string }).ROOM_JURISDICTION ?? "").trim();
  if (!jurisdiction) return ns;
  try {
    return ns.jurisdiction(jurisdiction as DurableObjectJurisdiction);
  } catch (err) {
    if (/not implemented in workerd/i.test(String(err))) {
      if (!warnedLocal.has(label)) {
        warnedLocal.add(label);
        console.warn(`[${label}] jurisdiction "${jurisdiction}" not supported locally – using the default namespace`);
      }
      return ns;
    }
    throw err;
  }
}

export function roomNamespace(env: Env): DurableObjectNamespace<RoomDO> {
  return inJurisdiction(env, env.ROOMS, "rooms");
}

export function roomStub(env: Env, code: string): DurableObjectStub<RoomDO> {
  return roomNamespace(env).getByName(code);
}

/** The singleton hall. Create a new stub per use (a stub that saw an exception stays broken). */
export function hallStub(env: Env): DurableObjectStub<HallDO> {
  return inJurisdiction(env, env.HALL, "hall").getByName(HALL_NAME);
}
