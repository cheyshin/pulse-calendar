-- Pulse Calendar accounts & per-user data (Cloudflare D1)
CREATE TABLE IF NOT EXISTS users (
  id      TEXT PRIMARY KEY,           -- login ID (lowercase)
  salt    TEXT NOT NULL,              -- PBKDF2 salt (hex)
  hash    TEXT NOT NULL,              -- PBKDF2-SHA256 hash (hex)
  created INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,        -- SHA-256 of the bearer token (raw token is never stored)
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS user_data (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  state   TEXT NOT NULL,              -- calendar state JSON (events, tasks, memos, settings)
  updated INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS login_fails (
  user_id TEXT PRIMARY KEY,
  n       INTEGER NOT NULL,
  until   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS photo_quota (
  user_id TEXT NOT NULL,
  day     TEXT NOT NULL,
  n       INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);
