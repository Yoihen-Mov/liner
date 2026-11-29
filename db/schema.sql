-- Liner schema (SQLite). Kept close to portable SQL so it can move to Postgres later.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  bio           TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'member', -- 'member' | 'moderator'
  suspended_at  TEXT,
  email         TEXT, -- lowercase; only for password resets, never shown. Not unique, so sign-up can't reveal who has an account
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

-- Single-use password reset links. Only a SHA-256 of the token is stored, so a database leak can't be used to reset.
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS password_resets_user ON password_resets(user_id, created_at);

-- Catalog, keyed by MusicBrainz ids
CREATE TABLE IF NOT EXISTS artists (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  sort_name         TEXT NOT NULL DEFAULT '',
  disambiguation    TEXT NOT NULL DEFAULT '',
  type              TEXT NOT NULL DEFAULT '',
  country           TEXT NOT NULL DEFAULT '',
  discog_fetched_at TEXT
);

-- An album is a MusicBrainz release group: editions and remasters share one page
CREATE TABLE IF NOT EXISTS albums (
  id                 TEXT PRIMARY KEY,
  title              TEXT NOT NULL,
  artist_id          TEXT REFERENCES artists(id),
  artist_credit      TEXT NOT NULL,
  primary_type       TEXT NOT NULL DEFAULT '',
  secondary_types    TEXT NOT NULL DEFAULT '',
  first_release_date TEXT NOT NULL DEFAULT '',
  tracks_fetched_at  TEXT,
  genres_fetched_at  TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS albums_artist ON albums(artist_id);
CREATE INDEX IF NOT EXISTS albums_title ON albums(title COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS albums_released ON albums(first_release_date);

-- Search index: one row per word of each artist name and each album's title and artist, so a
-- search reads only the rows starting with what was typed instead of scanning the catalog
-- (Turso bills by rows read). Kept up to date by src/lib/catalog-index.ts.
CREATE TABLE IF NOT EXISTS search_terms (
  term TEXT NOT NULL,
  kind TEXT NOT NULL, -- 'artist' | 'album'
  id   TEXT NOT NULL,
  PRIMARY KEY (term, kind, id)
) WITHOUT ROWID;

-- Small settings and job state, e.g. when the search index was last rebuilt
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tracks (
  album_id  TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  disc      INTEGER NOT NULL,
  position  INTEGER NOT NULL,
  title     TEXT NOT NULL,
  length_ms INTEGER,
  PRIMARY KEY (album_id, disc, position)
);

-- A log is one dated listen. rating is in half-stars: 1..10 (0.5 to 5 stars)
CREATE TABLE IF NOT EXISTS logs (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  album_id    TEXT NOT NULL REFERENCES albums(id),
  listened_on TEXT NOT NULL,
  rating      INTEGER CHECK (rating BETWEEN 1 AND 10),
  liked       INTEGER NOT NULL DEFAULT 0,
  review      TEXT,
  relisten    INTEGER NOT NULL DEFAULT 0,
  hidden_at   TEXT, -- review text hidden by a moderator; the diary entry and rating stay
  imported    INTEGER NOT NULL DEFAULT 0, -- 1 = brought in from a history import; kept out of feeds
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS logs_user ON logs(user_id, listened_on DESC);
CREATE INDEX IF NOT EXISTS logs_album ON logs(album_id);
CREATE INDEX IF NOT EXISTS logs_created ON logs(created_at DESC);

-- Each member's current opinion of an album (latest rating counts toward averages)
CREATE TABLE IF NOT EXISTS ratings (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  album_id   TEXT NOT NULL REFERENCES albums(id),
  rating     INTEGER CHECK (rating BETWEEN 1 AND 10),
  liked      INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, album_id)
);
CREATE INDEX IF NOT EXISTS ratings_album ON ratings(album_id);

CREATE TABLE IF NOT EXISTS review_likes (
  log_id     INTEGER NOT NULL REFERENCES logs(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (log_id, user_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id         INTEGER PRIMARY KEY,
  log_id     INTEGER NOT NULL REFERENCES logs(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  hidden_at  TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS comments_log ON comments(log_id, created_at);

CREATE TABLE IF NOT EXISTS follows (
  follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (follower_id, followee_id)
);

CREATE TABLE IF NOT EXISTS lists (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  ranked      INTEGER NOT NULL DEFAULT 0,
  hidden_at   TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS list_items (
  list_id  INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  album_id TEXT NOT NULL REFERENCES albums(id),
  position INTEGER NOT NULL,
  note     TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (list_id, album_id)
);

CREATE TABLE IF NOT EXISTS queue (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  album_id TEXT NOT NULL REFERENCES albums(id),
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, album_id)
);

-- Top 5 pinned albums on a profile
CREATE TABLE IF NOT EXISTS favorites (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 5),
  album_id TEXT NOT NULL REFERENCES albums(id),
  PRIMARY KEY (user_id, position)
);

-- ---------- Trust and safety ----------

-- Blocking is two-way: neither member sees or interacts with the other
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (blocker_id, blocked_id)
);

-- Muting is one-way and silent: the muted member is hidden from you only
CREATE TABLE IF NOT EXISTS mutes (
  muter_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (muter_id, muted_id)
);

-- Who each member should not see: anyone they blocked or muted, and anyone who blocked them
CREATE VIEW IF NOT EXISTS hidden_pairs AS
  SELECT blocker_id AS viewer_id, blocked_id AS hidden_id FROM blocks
  UNION SELECT blocked_id, blocker_id FROM blocks
  UNION SELECT muter_id, muted_id FROM mutes;

CREATE TABLE IF NOT EXISTS reports (
  id          INTEGER PRIMARY KEY,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('review', 'comment', 'list', 'member')),
  target_id   INTEGER NOT NULL,
  reason      TEXT NOT NULL,
  details     TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'actioned', 'dismissed')),
  resolution  TEXT NOT NULL DEFAULT '',
  resolved_by INTEGER REFERENCES users(id),
  resolved_at TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS reports_open ON reports(status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS reports_once ON reports(reporter_id, target_type, target_id) WHERE status = 'open';

-- Sudden waves of ratings on one album from new accounts, flagged for a moderator (src/lib/trust.ts)
CREATE TABLE IF NOT EXISTS rating_flags (
  id          INTEGER PRIMARY KEY,
  album_id    TEXT NOT NULL REFERENCES albums(id),
  summary     TEXT NOT NULL,            -- what was seen, in words, for the moderator
  user_ids    TEXT NOT NULL DEFAULT '', -- the newer accounts involved, comma-separated
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'excluded', 'dismissed')),
  resolved_by INTEGER REFERENCES users(id),
  resolved_at TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS rating_flags_album ON rating_flags(album_id, created_at);
CREATE INDEX IF NOT EXISTS rating_flags_status ON rating_flags(status, created_at);

-- ---------- Notifications ----------
CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, -- who is told
  actor_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, -- who did it
  type       TEXT NOT NULL CHECK (type IN ('follow', 'like', 'comment')),
  log_id     INTEGER REFERENCES logs(id) ON DELETE CASCADE,
  comment_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  read_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, created_at DESC);

-- ---------- Track ratings (inside an album log) ----------
CREATE TABLE IF NOT EXISTS track_ratings (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  album_id   TEXT NOT NULL REFERENCES albums(id),
  disc       INTEGER NOT NULL,
  position   INTEGER NOT NULL,
  rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 10),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, album_id, disc, position)
);
CREATE INDEX IF NOT EXISTS track_ratings_album ON track_ratings(album_id);

-- ---------- History imports ----------
CREATE TABLE IF NOT EXISTS imports (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source      TEXT NOT NULL, -- 'spotify' | 'csv' | 'lastfm'
  status      TEXT NOT NULL DEFAULT 'queued', -- queued | running | done | failed
  total       INTEGER NOT NULL DEFAULT 0,
  processed   INTEGER NOT NULL DEFAULT 0,
  matched     INTEGER NOT NULL DEFAULT 0,
  error       TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS import_items (
  import_id   INTEGER NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
  artist      TEXT NOT NULL,
  album       TEXT NOT NULL,
  listened_on TEXT NOT NULL,
  rating      INTEGER CHECK (rating BETWEEN 1 AND 10),
  album_id    TEXT,
  status      TEXT NOT NULL DEFAULT 'pending', -- pending | matched | unmatched
  PRIMARY KEY (import_id, artist, album)
);

-- ---------- Genres (top MusicBrainz genres per album, for stats) ----------
CREATE TABLE IF NOT EXISTS album_genres (
  album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  genre    TEXT NOT NULL,
  votes    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (album_id, genre)
);
CREATE INDEX IF NOT EXISTS album_genres_genre ON album_genres(genre);

-- ---------- Listening sync ----------
-- A member's linked ListenBrainz or Last.fm account. Liner only reads their public plays, to
-- suggest albums to log; the link and the plays are never shown to anyone else.
CREATE TABLE IF NOT EXISTS listening_links (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  service    TEXT NOT NULL CHECK (service IN ('listenbrainz', 'lastfm')),
  username   TEXT NOT NULL,
  cursor     INTEGER NOT NULL DEFAULT 0, -- unix seconds of the newest play read so far
  synced_at  TEXT,
  error      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Plays per album in the member's current run of listening to it. A gap of 30 days starts a new run.
CREATE TABLE IF NOT EXISTS album_plays (
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  album_id     TEXT NOT NULL REFERENCES albums(id),
  plays        INTEGER NOT NULL DEFAULT 0,
  song_count   INTEGER NOT NULL DEFAULT 0,
  songs        TEXT NOT NULL DEFAULT '', -- the different songs played, normalized, one per line (at most 40)
  first_played TEXT NOT NULL, -- ISO 8601, UTC
  last_played  TEXT NOT NULL,
  dismissed_at TEXT,
  PRIMARY KEY (user_id, album_id)
);
CREATE INDEX IF NOT EXISTS album_plays_recent ON album_plays(user_id, last_played);

-- Album names as streaming services spell them, matched to the catalog once and remembered
CREATE TABLE IF NOT EXISTS album_names (
  name_key   TEXT PRIMARY KEY, -- normalized artist, a newline, then the normalized album title
  album_id   TEXT,             -- null: looked up, no confident match
  checked_at TEXT NOT NULL
) WITHOUT ROWID;
