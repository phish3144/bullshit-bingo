// SQLite schema of one RoomDO. Created ONLY in createRoom(): lookups of unknown codes must never write
// (a Durable Object that never writes does not exist after it shuts down). See docs/PLAN.md §5.8.

export const SCHEMA_STATEMENTS = [
  // key/value: "room" → RoomRecord JSON (incl. seq, lastActivityAt, schemaVersion)
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS players (
     id TEXT PRIMARY KEY,
     token_hash TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL,
     name_key TEXT NOT NULL,
     color TEXT NOT NULL,
     emoji TEXT,
     joined_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL,
     status TEXT NOT NULL DEFAULT 'active',   -- active | kicked | left
     online INTEGER NOT NULL DEFAULT 0
   )`,
  // Names are unique among active players only; kicked/left players free their name.
  `CREATE UNIQUE INDEX IF NOT EXISTS players_active_name ON players(name_key) WHERE status = 'active'`,
  `CREATE TABLE IF NOT EXISTS terms (
     id TEXT PRIMARY KEY,
     text TEXT NOT NULL,
     key TEXT NOT NULL UNIQUE,
     source TEXT NOT NULL,                    -- default | custom
     enabled INTEGER NOT NULL,
     added_by TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS rounds (
     no INTEGER PRIMARY KEY,
     started_at INTEGER NOT NULL,
     ended_at INTEGER,
     card_size INTEGER NOT NULL,
     free_center INTEGER NOT NULL,           -- effective (only odd sizes)
     pool_json TEXT NOT NULL                 -- snapshot of enabled term ids at round start
   )`,
  `CREATE TABLE IF NOT EXISTS cards (
     round_no INTEGER NOT NULL,
     player_id TEXT NOT NULL,
     seed TEXT NOT NULL,                     -- 128 bit hex
     cells_json TEXT NOT NULL,
     marks INTEGER NOT NULL DEFAULT 0,
     bingo_at INTEGER,
     place INTEGER,
     line_json TEXT,
     PRIMARY KEY (round_no, player_id)
   )`,
  `CREATE TABLE IF NOT EXISTS events (
     seq INTEGER PRIMARY KEY,
     round_no INTEGER,
     ts INTEGER NOT NULL,
     type TEXT NOT NULL,
     player_id TEXT,
     cell INTEGER,
     payload_json TEXT NOT NULL              -- the FeedEvent as sent to clients
   )`,
];
