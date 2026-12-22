// German fallback texts for protocol error codes. Server messages are preferred when present.
import type { ErrorCode } from "../../shared/protocol";

const TEXT: Record<ErrorCode, string> = {
  bad_request: "Das hat der Server nicht verstanden.",
  too_large: "Die Nachricht war zu groß.",
  not_authenticated: "Nicht angemeldet – bitte neu laden.",
  forbidden: "Das darf nur der Host.",
  not_found: "Nicht gefunden.",
  room_full: "Der Raum ist voll.",
  round_not_running: "Gerade läuft keine Runde.",
  stale_round: "Diese Runde ist schon vorbei.",
  cell_invalid: "Dieses Feld gibt es nicht.",
  cell_locked: "Dieses Feld gehört zu deiner Gewinnlinie und bleibt markiert.",
  name_invalid: "Der Name ist ungültig (2–32 Zeichen, keine Sonderzeichen).",
  name_taken: "Der Name ist schon vergeben.",
  terms_invalid: "Mindestens ein Begriff ist ungültig.",
  pool_too_small: "Zu wenige Begriffe für diese Kartengröße.",
  rate_limited: "Langsam! Zu viele Aktionen auf einmal.",
  internal: "Der Server hat sich verschluckt. Bitte nochmal versuchen.",
  admin_disabled: "Der Admin-Bereich ist noch nicht eingerichtet.",
};

export function errorText(code: string, serverMessage?: string): string {
  if (serverMessage) return serverMessage;
  return (TEXT as Record<string, string>)[code] ?? "Das hat nicht geklappt.";
}
