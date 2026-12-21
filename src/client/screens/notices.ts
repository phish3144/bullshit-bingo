import { signal } from "@preact/signals";

/** One-shot notice shown at the top of the room view (e.g. adjusted name after joining). */
export const roomNotice = signal<{ text: string; rename?: boolean } | null>(null);
