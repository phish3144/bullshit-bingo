// Error codes with German, user-safe default messages. Shared by HTTP responses and WebSocket `error` messages.
import type { ErrorCode } from "../shared/protocol";

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  bad_request: "Ungültige Anfrage.",
  too_large: "Die Nachricht ist zu groß.",
  not_authenticated: "Nicht angemeldet.",
  forbidden: "Das darf nur der Host.",
  not_found: "Diesen Raum gibt es nicht (mehr).",
  room_full: "Der Raum ist voll.",
  round_not_running: "Gerade läuft keine Runde.",
  stale_round: "Diese Runde ist bereits vorbei.",
  cell_invalid: "Dieses Feld gibt es nicht.",
  cell_locked: "Felder deiner Gewinnlinie bleiben markiert.",
  name_invalid: "Dieser Name geht leider nicht.",
  name_taken: "Dieser Name ist schon vergeben.",
  terms_invalid: "Die Begriffe sind ungültig.",
  pool_too_small: "Zu wenige Begriffe für diese Kartengröße.",
  rate_limited: "Zu viele Anfragen – bitte kurz warten.",
  internal: "Da ist etwas schiefgelaufen. Bitte nochmal versuchen.",
  admin_disabled: "Der Admin-Bereich ist noch nicht eingerichtet.",
};

/** Expected, user-facing failure. Thrown inside room handlers and turned into `error` / ApiError. */
export class AppError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message?: string) {
    super(message ?? ERROR_MESSAGES[code]);
    this.name = "AppError";
    this.code = code;
  }
}

export const HTTP_STATUS: Record<ErrorCode, 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 | 503> = {
  bad_request: 400,
  too_large: 413,
  not_authenticated: 403,
  forbidden: 403,
  not_found: 404,
  room_full: 409,
  round_not_running: 400,
  stale_round: 400,
  cell_invalid: 400,
  cell_locked: 400,
  name_invalid: 400,
  name_taken: 409,
  terms_invalid: 400,
  pool_too_small: 400,
  rate_limited: 429,
  internal: 500,
  admin_disabled: 503,
};
