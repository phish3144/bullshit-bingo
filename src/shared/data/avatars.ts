// Avatar palette (12 colours, readable with white text) and curated emoji list. See docs/PLAN.md §6.3.
// Colours are tuned for the "Bingohalle" design (Entwurf 2) on a dark purple background.

export const AVATAR_COLORS: Record<string, string> = {
  c01: "#e0115f",
  c02: "#c2410c",
  c03: "#a16207",
  c04: "#15803d",
  c05: "#0f766e",
  c06: "#0369a1",
  c07: "#1d4ed8",
  c08: "#6d28d9",
  c09: "#a21caf",
  c10: "#be123c",
  c11: "#4d7c0f",
  c12: "#475569",
};

export const AVATAR_COLOR_IDS = Object.keys(AVATAR_COLORS);

export const AVATAR_EMOJIS = [
  "🐧", "🦡", "🐹", "🦔", "🐨", "🦦", "🐼", "🦝", "🦫", "🐬", "🦩", "🦚", "🐙", "🦉", "🐴", "🦊",
  "🐜", "🦒", "🐌", "🐢", "🐄", "🐐", "🐝", "🦭", "🦙", "🦥", "🦏", "🦌", "🦓", "🦎", "🦘",
  "☕", "📎", "📊", "📈", "🗂️", "💼", "🖊️", "📌", "⏰",
];
