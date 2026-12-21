import { signal } from "@preact/signals";

export type RoomDialog = "newRound" | "players" | "close" | "leave" | "profile" | null;

/** Which room dialog is open (only one room view exists at a time). */
export const roomDialog = signal<RoomDialog>(null);
