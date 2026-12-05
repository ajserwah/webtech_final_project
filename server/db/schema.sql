-- Case Closed database schema.
-- Safe to run more than once: every statement uses IF NOT EXISTS.
-- Apply with: npm run db:setup

-- Player accounts. Emails are stored lower-case (server/api/auth.js), so the
-- UNIQUE index makes one account per address. password_hash is bcrypt.
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  display_name  TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Login sessions, read and written by our own store in
-- server/db/session-store.js. sid is the session id from the cc.sid cookie,
-- sess the session data as JSON, expire when it stops counting. Same shape
-- as the table connect-pg-simple expects, should we ever swap to it.
CREATE TABLE IF NOT EXISTS sessions (
  sid    VARCHAR NOT NULL PRIMARY KEY,
  sess   JSON NOT NULL,
  expire TIMESTAMP(6) NOT NULL
);

-- Speeds up the regular delete of expired sessions.
CREATE INDEX IF NOT EXISTS sessions_expire_idx ON sessions (expire);

-- One play-through of a case by a user.
-- id looks like r_ followed by 16 hex characters. site_key is the random
-- part of the run's case-site address (/r/<site_key>/...), UNIQUE so the
-- sites origin can find the run from the address alone. case_id is a
-- folder name in cases/ (cases are files, not rows, so there's no foreign key).
-- score is null until the run is closed.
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

-- How a closed run's score was made (base, hints, wrongAccusations,
-- extraClues, timeBonus). Added after runs existed, so ALTER for old databases.
ALTER TABLE runs ADD COLUMN IF NOT EXISTS score_breakdown JSONB;

-- Clues a run has found by submitting the right clue token. UNIQUE so the
-- same clue saved twice stays one row.
CREATE TABLE IF NOT EXISTS found_clues (
  run_id   TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  clue_id  TEXT NOT NULL,
  found_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_id, clue_id)
);

CREATE INDEX IF NOT EXISTS found_clues_run_id_idx ON found_clues (run_id);

-- Every hint given, with its level (1, 2, 3... per clue). Scoring reads the
-- levels to work out the hint cost.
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

-- Every accusation, right or wrong. Wrong ones cost points; noProof ones
-- don't (server/engine/scoring.js).
CREATE TABLE IF NOT EXISTS accusations (
  run_id     TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  suspect_id TEXT NOT NULL,
  result     TEXT NOT NULL CHECK (result IN ('correct', 'noProof', 'wrong')),
  made_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS accusations_run_id_idx ON accusations (run_id);

-- Suspect chat (Jeffrey's feature). One row per message, the player's and the
-- suspect's replies alike. The per-case message cap counts the player's rows.
CREATE TABLE IF NOT EXISTS chat_messages (
  id         SERIAL PRIMARY KEY,
  run_id     TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  suspect_id TEXT NOT NULL,
  role       TEXT NOT NULL CHECK (role IN ('player', 'suspect')),
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_messages_run_id_idx ON chat_messages (run_id, created_at);

-- Badges a player has earned. Badge rules and names live in code; a badge is
-- earned once per player.
CREATE TABLE IF NOT EXISTS badges (
  user_id   INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  badge_id  TEXT NOT NULL,
  earned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, badge_id)
);

-- Team mode (built later): a team plays one case together, joined by code.
-- Not used by any route yet.
CREATE TABLE IF NOT EXISTS teams (
  id         SERIAL PRIMARY KEY,
  case_id    TEXT NOT NULL,
  join_code  TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS team_members (
  team_id   INTEGER NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, user_id)
);

CREATE INDEX IF NOT EXISTS team_members_user_id_idx ON team_members (user_id);
