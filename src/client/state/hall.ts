// Shared state for the "Halle": global config (terms + defaults), open rooms and the leaderboard.
// See src/shared/api.ts (block "Hall") and docs/PLAN.md §17.
import { type Signal, signal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import {
  type ConfigResponse,
  GLOBAL_DEFAULTS_INITIAL,
  type LeaderboardResponse,
  type RoomListing,
} from "../../shared/api";
import { api } from "../net/http";

export type Loadable<T> =
  { kind: "loading"; data: T | null } | { kind: "ok"; data: T } | { kind: "error"; data: T | null; message: string };

export const config = signal<Loadable<ConfigResponse>>({ kind: "loading", data: null });
export const openRooms = signal<Loadable<RoomListing[]>>({ kind: "loading", data: null });
export const leaderboard = signal<Loadable<LeaderboardResponse>>({ kind: "loading", data: null });

function message(e: unknown): string {
  return e instanceof Error ? e.message : "Das hat nicht geklappt.";
}

async function load<T>(sig: Signal<Loadable<T>>, fn: () => Promise<T>): Promise<void> {
  const prev = sig.value.data;
  if (sig.value.kind === "error") sig.value = { kind: "loading", data: prev };
  try {
    sig.value = { kind: "ok", data: await fn() };
  } catch (e) {
    // keep the last good data so a hiccup does not empty the page
    sig.value = { kind: "error", data: prev, message: message(e) };
  }
}

let configInFlight: Promise<void> | null = null;
export function loadConfig(): Promise<void> {
  configInFlight ??= load(config, api.config).finally(() => {
    configInFlight = null;
  });
  return configInFlight;
}

export const loadRooms = () => load(openRooms, async () => (await api.rooms()).rooms);
export const loadLeaderboard = () => load(leaderboard, api.leaderboard);

/** Hours of inactivity until a room is deleted (from the admin defaults, 24 until loaded). */
export function roomTtlHours(): number {
  return config.value.data?.defaults.roomTtlHours ?? GLOBAL_DEFAULTS_INITIAL.roomTtlHours;
}

/**
 * Calls `fn` now and then every `ms` while the page is visible. Pauses when the tab is hidden and
 * refreshes immediately when it becomes visible again. Never runs two calls at once.
 */
export function useVisiblePoll(fn: () => Promise<unknown> | unknown, ms: number, deps: unknown[] = []): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let alive = true;
    let gen = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async (g: number) => {
      try {
        await ref.current();
      } catch {
        // callers keep their own error state
      }
      if (alive && g === gen && document.visibilityState !== "hidden") timer = setTimeout(() => void run(g), ms);
    };
    const start = () => {
      clearTimeout(timer);
      void run(++gen);
    };
    const stop = () => {
      gen++;
      clearTimeout(timer);
    };
    const onVis = () => (document.visibilityState === "hidden" ? stop() : start());
    if (document.visibilityState !== "hidden") start();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      stop();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, deps);
}
