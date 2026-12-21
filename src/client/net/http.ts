// HTTP API client. See src/shared/api.ts and docs/PLAN.md §5.2.
import type {
  ApiError,
  CreateRoomRequest,
  CreateRoomResponse,
  JoinRequest,
  JoinResponse,
  RoomInfoResponse,
} from "../../shared/api";
import { transport } from "./transport";

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function fallbackMessage(status: number): string {
  if (status === 0) return "Keine Verbindung zum Server. Bist du online?";
  if (status === 404) return "Raum nicht gefunden.";
  if (status === 409) return "Der Raum ist voll.";
  if (status === 429) return "Zu viele Versuche – bitte warte kurz und probier es dann nochmal.";
  if (status >= 500) return "Der Server hat gerade Schluckauf. Bitte gleich nochmal versuchen.";
  return "Das hat nicht geklappt. Bitte Eingaben prüfen.";
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await transport.fetch(path, {
      method,
      headers:
        body === undefined
          ? { accept: "application/json" }
          : { "content-type": "application/json", accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiFailure(0, "network", fallbackMessage(0));
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = (data ?? {}) as Partial<ApiError>;
    const code = typeof err.error === "string" ? err.error : res.status === 404 ? "not_found" : `http_${res.status}`;
    const message = typeof err.message === "string" && err.message ? err.message : fallbackMessage(res.status);
    throw new ApiFailure(res.status, code, message);
  }
  return data as T;
}

const enc = encodeURIComponent;

export const api = {
  createRoom: (req: CreateRoomRequest) => call<CreateRoomResponse>("POST", "/api/rooms", req),
  roomInfo: (code: string) => call<RoomInfoResponse>("GET", `/api/rooms/${enc(code)}`),
  join: (code: string, req: JoinRequest) => call<JoinResponse>("POST", `/api/rooms/${enc(code)}/players`, req),
};

/** Used by the socket client after failed connects: does the room still exist? */
export async function checkRoomExists(code: string): Promise<"ok" | "gone" | "unknown"> {
  try {
    await api.roomInfo(code);
    return "ok";
  } catch (e) {
    return e instanceof ApiFailure && e.status === 404 ? "gone" : "unknown";
  }
}
