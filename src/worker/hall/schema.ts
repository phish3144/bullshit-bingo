// SQLite schema of the singleton HallDO. Created on first use (the hall is a singleton, so no lookup garbage).

export const HALL_SCHEMA_VERSION = 1;

export const HALL_SCHEMA_STATEMENTS = [
  // key/value: "schema_version", "settings" (GlobalDefaults JSON)
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  // Room directory, one row per open room (as last reported by the room).
  `CREATE TABLE IF NOT EXISTS rooms (
     code TEXT PRIMARY KEY,
     title TEXT,
     host_name TEXT NOT NULL,
     phase TEXT NOT NULL,
     round INTEGER NOT NULL,
     player_count INTEGER NOT NULL,
     max_players INTEGER NOT NULL,
     card_size INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     ttl_ms INTEGER NOT NULL                 -- the room's inactivity TTL, for pruning dead entries
   )`,
  // Leaderboard, one row per name key (shared/names.ts nameKey).
  `CREATE TABLE IF NOT EXISTS leaderboard (
     key TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     points INTEGER NOT NULL DEFAULT 0,
     wins INTEGER NOT NULL DEFAULT 0,
     seconds INTEGER NOT NULL DEFAULT 0,
     thirds INTEGER NOT NULL DEFAULT 0,
     bingos INTEGER NOT NULL DEFAULT 0,
     last_at INTEGER NOT NULL
   )`,
  // Bingos already counted (idempotency of room reports). Pruned after the maximum room age.
  `CREATE TABLE IF NOT EXISTS scored (
     room_code TEXT NOT NULL,
     round_no INTEGER NOT NULL,
     player_id TEXT NOT NULL,
     at INTEGER NOT NULL,
     PRIMARY KEY (room_code, round_no, player_id)
   )`,
  `CREATE INDEX IF NOT EXISTS scored_at ON scored(at)`,
  // Global default term list. Built-ins keep their ids d001…, admin-added terms get a_<random>.
  `CREATE TABLE IF NOT EXISTS terms (
     id TEXT PRIMARY KEY,
     text TEXT NOT NULL,
     key TEXT NOT NULL UNIQUE,
     category TEXT NOT NULL,
     source TEXT NOT NULL,                   -- default | admin
     enabled INTEGER NOT NULL
   )`,
];
