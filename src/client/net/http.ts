// HTTP API client. See src/shared/api.ts and docs/PLAN.md §5.2.
import type {
  AdminKickRequest,
  AdminLoginResponse,
  AdminMergeRequest,
  AdminRoomResponse,
  AdminTermCreate,
  AdminTermPatch,
  AdminTermsResponse,
  ApiError,
  ConfigResponse,
  CreateRoomRequest,
  CreateRoomResponse,
  GlobalDefaults,
  GlobalTerm,
  JoinRequest,
  JoinResponse,
  LeaderboardEntry,
  LeaderboardResponse,
  RoomInfoResponse,
  RoomListResponse,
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
  if (status === 401) return "Nicht (mehr) angemeldet – bitte neu anmelden.";
  if (status === 404) return "Nicht gefunden – vielleicht gibt es das nicht mehr.";
  if (status === 409) return "Der Raum ist voll.";
  if (status === 429) return "Zu viele Versuche – bitte warte kurz und probier es dann nochmal.";
  if (status >= 500) return "Der Server hat gerade Schluckauf. Bitte gleich nochmal versuchen.";
  return "Das hat nicht geklappt. Bitte Eingaben prüfen.";
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

async function call<T>(method: Method, path: string, body?: unknown, bearer?: string): Promise<T> {
  let res: Response;
  const headers: Record<string, string> = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  try {
    res = await transport.fetch(path, {
      method,
      headers,
      cache: "no-store",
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
  config: () => call<ConfigResponse>("GET", "/api/config"),
  rooms: () => call<RoomListResponse>("GET", "/api/rooms"),
  leaderboard: () => call<LeaderboardResponse>("GET", "/api/leaderboard"),
};

/** Admin endpoints; every call except login needs the token (Authorization: Bearer). */
export const adminApi = {
  login: (password: string) => call<AdminLoginResponse>("POST", "/api/admin/login", { password }),
  room: (t: string, code: string) => call<AdminRoomResponse>("GET", `/api/admin/rooms/${enc(code)}`, undefined, t),
  closeRoom: (t: string, code: string) => call<null>("POST", `/api/admin/rooms/${enc(code)}/close`, undefined, t),
  kick: (t: string, code: string, req: AdminKickRequest) =>
    call<null>("POST", `/api/admin/rooms/${enc(code)}/kick`, req, t),
  terms: (t: string) => call<AdminTermsResponse>("GET", "/api/admin/terms", undefined, t),
  addTerm: (t: string, req: AdminTermCreate) => call<{ term: GlobalTerm }>("POST", "/api/admin/terms", req, t),
  patchTerm: (t: string, id: string, req: AdminTermPatch) =>
    call<{ term: GlobalTerm }>("PATCH", `/api/admin/terms/${enc(id)}`, req, t),
  deleteTerm: (t: string, id: string) => call<null>("DELETE", `/api/admin/terms/${enc(id)}`, undefined, t),
  settings: (t: string) => call<GlobalDefaults>("GET", "/api/admin/settings", undefined, t),
  saveSettings: (t: string, req: Partial<GlobalDefaults>) => call<GlobalDefaults>("PUT", "/api/admin/settings", req, t),
  deleteEntry: (t: string, key: string) => call<null>("DELETE", `/api/admin/leaderboard/${enc(key)}`, undefined, t),
  merge: (t: string, req: AdminMergeRequest) =>
    call<{ entry: LeaderboardEntry }>("POST", "/api/admin/leaderboard/merge", req, t),
  reset: (t: string) => call<null>("POST", "/api/admin/leaderboard/reset", undefined, t),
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
