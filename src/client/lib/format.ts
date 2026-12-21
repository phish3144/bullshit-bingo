import { AVATAR_COLORS } from "../../shared/data/avatars";

export function medal(place: number): string {
  return place === 1 ? "🥇" : place === 2 ? "🥈" : place === 3 ? "🥉" : "🏅";
}

/** "23:41 min" or "1:02:03 h". */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)} h` : `${m}:${pad(s)} min`;
}

export function ago(ts: number, now: number): string {
  const s = Math.round((now - ts) / 1000);
  if (s < 45) return "gerade eben";
  if (s < 3600) return `vor ${Math.max(1, Math.round(s / 60))} Min.`;
  const h = Math.round(s / 3600);
  return h === 1 ? "vor 1 Std." : `vor ${h} Std.`;
}

export function clock(ts: number): string {
  return new Date(ts).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const chars = words.map((w) => Array.from(w)[0] ?? "").join("");
  return Array.from(chars).slice(0, 2).join("").toUpperCase() || "?";
}

export function colorOf(id: string | null | undefined): string {
  return (id && AVATAR_COLORS[id]) || "#475569";
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}
