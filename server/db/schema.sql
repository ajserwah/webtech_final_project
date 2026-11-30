-- Case Closed database schema.
-- Safe to run more than once: every statement uses IF NOT EXISTS.
-- Apply with: npm run db:setup

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  display_name  TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Login sessions. Same shape as the table connect-pg-simple expects
-- (sid, sess, expire), so express-session can switch to that store later.
-- We are NOT adding connect-pg-simple yet: the group has to agree first.
CREATE TABLE IF NOT EXISTS sessions (
  sid    VARCHAR NOT NULL PRIMARY KEY,
  sess   JSON NOT NULL,
  expire TIMESTAMP(6) NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_expire_idx ON sessions (expire);

-- One play-through of a case by a user.
CREATE TABLE IF NOT EXISTS runs (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  case_id    TEXT NOT NULL,
  site_key   TEXT NOT NULL UNIQUE,
  mode       TEXT NOT NULL CHECK (mode IN ('story', 'timed', 'hard')),
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  score      INTEGER,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS runs_user_id_idx ON runs (user_id);

CREATE TABLE IF NOT EXISTS found_clues (
  run_id   TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  clue_id  TEXT NOT NULL,
  found_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_id, clue_id)
);

CREATE INDEX IF NOT EXISTS found_clues_run_id_idx ON found_clues (run_id);

CREATE TABLE IF NOT EXISTS hints_used (
  run_id  TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  clue_id TEXT NOT NULL,
  level   INTEGER NOT NULL,
  used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hints_used_run_id_idx ON hints_used (run_id);

-- Clue-to-suspect links drawn on the evidence board.
CREATE TABLE IF NOT EXISTS links (
  run_id     TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  clue_id    TEXT NOT NULL,
  suspect_id TEXT NOT NULL,
  UNIQUE (run_id, clue_id, suspect_id)
);

CREATE INDEX IF NOT EXISTS links_run_id_idx ON links (run_id);

CREATE TABLE IF NOT EXISTS accusations (
  run_id     TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  suspect_id TEXT NOT NULL,
  result     TEXT NOT NULL CHECK (result IN ('correct', 'noProof', 'wrong')),
  made_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS accusations_run_id_idx ON accusations (run_id);
