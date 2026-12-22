// GlobalDefaults (admin settings for new rooms): merging stored values with the initial ones and applying patches.
import { GLOBAL_DEFAULTS_INITIAL, type GlobalDefaults } from "../../shared/api";
import type { CardSize } from "../../shared/model";
import { GLOBAL_DEFAULT_BOUNDS } from "../../shared/protocol.schema";

const inRange = (v: unknown, r: { min: number; max: number }): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= r.min && v <= r.max;

/** Stored JSON → valid GlobalDefaults; missing or invalid fields fall back to GLOBAL_DEFAULTS_INITIAL. */
export function normalizeDefaults(raw: unknown): GlobalDefaults {
  const o = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const d = GLOBAL_DEFAULTS_INITIAL;
  const b = GLOBAL_DEFAULT_BOUNDS;
  return {
    cardSize: o.cardSize === 3 || o.cardSize === 4 || o.cardSize === 5 ? (o.cardSize as CardSize) : d.cardSize,
    freeCenter: typeof o.freeCenter === "boolean" ? o.freeCenter : d.freeCenter,
    maxPlayers: inRange(o.maxPlayers, b.maxPlayers) ? o.maxPlayers : d.maxPlayers,
    roomTtlHours: inRange(o.roomTtlHours, b.roomTtlHours) ? o.roomTtlHours : d.roomTtlHours,
    minPlayersForLeaderboard: inRange(o.minPlayersForLeaderboard, b.minPlayersForLeaderboard)
      ? o.minPlayersForLeaderboard
      : d.minPlayersForLeaderboard,
  };
}

/** Applies a (schema-validated) partial update; values outside the bounds are ignored. */
export function applyDefaultsPatch(current: GlobalDefaults, patch: Partial<GlobalDefaults>): GlobalDefaults {
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  return normalizeDefaults({ ...current, ...defined });
}

export const hoursToMs = (h: number): number => h * 60 * 60 * 1000;

/** German message for a failed settings validation (path from the schema). */
export function settingsProblemMessage(path: string): string {
  const b = GLOBAL_DEFAULT_BOUNDS;
  switch (path) {
    case "cardSize":
      return "Die Kartengröße muss 3, 4 oder 5 sein.";
    case "freeCenter":
      return "Freifeld muss an oder aus sein.";
    case "maxPlayers":
      return `Max. Spieler muss eine ganze Zahl von ${b.maxPlayers.min} bis ${b.maxPlayers.max} sein.`;
    case "roomTtlHours":
      return `Die Aufbewahrung muss eine ganze Zahl von ${b.roomTtlHours.min} bis ${b.roomTtlHours.max} Stunden sein.`;
    case "minPlayersForLeaderboard":
      return `Mindestspieler für die Rangliste muss eine ganze Zahl von ${b.minPlayersForLeaderboard.min} bis ${b.minPlayersForLeaderboard.max} sein.`;
    default:
      return "Ungültige Einstellungen.";
  }
}
