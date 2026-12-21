// Timing and size limits of a room. See docs/PLAN.md §3, §5.7–§5.9.

export const SCHEMA_VERSION = 1;

export const ROOM_TTL_MS = 24 * 60 * 60 * 1000; // inactivity
export const ROOM_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // hard limit
export const HOST_GRACE_MS = 90_000; // host offline → auto transfer
export const STALE_SOCKET_MS = 75_000; // no auto-response pong for this long → socket is dead
export const PENDING_TIMEOUT_MS = 30_000; // socket without `hello`
export const SWEEP_INTERVAL_MS = 60_000; // presence sweep via alarm while sockets are open …
export const SWEEP_IDLE_CUTOFF_MS = 15 * 60_000; // … and the room saw activity recently
export const PRESENCE_CHECK_THROTTLE_MS = 5_000; // stale check during normal message processing
export const SEEN_UPDATE_MS = 10_000; // how often a socket's attachment records "last message seen"
export const ACTIVITY_WRITE_INTERVAL_MS = 5 * 60_000; // lastActivityAt is persisted at most this often on its own

export const FEED_BUFFER = 200;
export const MAX_SOCKETS_PER_PLAYER = 3;
export const MAX_PENDING_SOCKETS = 20;
export const DEFAULT_MAX_PLAYERS = 50;
export const TITLE_MAX_LENGTH = 60; // graphemes
