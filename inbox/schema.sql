CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  install TEXT NOT NULL,
  kind TEXT NOT NULL,
  tess TEXT, spotify TEXT, macos TEXT,
  status TEXT,
  body TEXT
);
CREATE INDEX IF NOT EXISTS reports_install ON reports(install, at);
CREATE INDEX IF NOT EXISTS reports_at ON reports(at);
CREATE TABLE IF NOT EXISTS limits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL);
-- Support chat reuses `limits` (no second counter table). Keys are chat:p:<token sha> and chat:s for requests,
-- chat:tp:<token sha> and chat:ts for tokens taken from a parsed upstream `usage`. Windows end at UTC midnight.
-- A malformed upstream body must not rewrite a row back to zero; token rows change only when usage parses.
-- The newest rescue serial Macs should wake for. One row, written only by the owner's rescue tool.
CREATE TABLE IF NOT EXISTS wake (id INTEGER PRIMARY KEY CHECK (id = 1), serial INTEGER NOT NULL);
-- Support reports, from the one support bot people message. A row is everything needed to file an issue: what the
-- person said, what the bot worked out, the priority and areas it suggests, and the finished write-up. `person` is the
-- token's label, never a Telegram id or a name, and `issue` records which GitHub issue it became.
CREATE TABLE IF NOT EXISTS support_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  person TEXT,
  install TEXT,
  tess TEXT, spotify TEXT, macos TEXT,
  priority TEXT NOT NULL,
  areas TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  words TEXT,
  diagnosis TEXT,
  body TEXT,
  issue TEXT,
  filed_at INTEGER,
  recording TEXT,
  -- A still of the Spotify window. Same rules as recording: written, never read back, deleted when the
  -- report is filed or after 14 days. A database created before this column needs:
  -- ALTER TABLE support_reports ADD COLUMN image TEXT;
  image TEXT,
  -- A fingerprint of this report's own scrubbed fields and the token that sent it (#195). Two identical posts from one
  -- token upsert onto this row instead of making a second one, so a retry after a late screenshot reuses the report.
  -- A database created before this column needs both halves of this migration, and they go together:
  --   ALTER TABLE support_reports ADD COLUMN dedupe TEXT;
  --   CREATE UNIQUE INDEX IF NOT EXISTS support_reports_dedupe ON support_reports(token_id, dedupe);
  dedupe TEXT,
  -- The token that created the report. A recording may only be uploaded by the same token: labels are not unique, and
  -- a sequential id alone would let any valid poster overwrite someone else's screen.
  token_id INTEGER
);
CREATE INDEX IF NOT EXISTS support_reports_at ON support_reports(at);
-- The other half of the `dedupe` migration above: together with the column, this is what turns a repeated post into
-- the same row. Rows written before it have a NULL fingerprint and are never merged.
CREATE UNIQUE INDEX IF NOT EXISTS support_reports_dedupe ON support_reports(token_id, dedupe);
-- One row per approved poster. Only the SHA-256 of a token is stored, so this table cannot leak one; revoking is a
-- one-line update and the token stops working on the next request.
CREATE TABLE IF NOT EXISTS support_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  sha TEXT NOT NULL UNIQUE,
  added INTEGER NOT NULL,
  revoked INTEGER
);
-- A private invitation to Tess Support for one Mac (#137). The Mac's 32-hex install id is never stored, only its
-- SHA-256, so this table cannot be used to invite or identify a Mac from a copy of the database. There is no token
-- here: the one-time `tess_...` token is minted inside the Worker at claim time, stored hashed in support_tokens, and
-- shown once. `claimed_at`, `revoked_at` and `expires_at` are what make a claim work exactly once.
CREATE TABLE IF NOT EXISTS support_invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  install_hash TEXT NOT NULL,
  label TEXT NOT NULL,
  claimed_at INTEGER,
  revoked_at INTEGER,
  token_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_support_invites_install ON support_invites(install_hash);

-- Titles of open issues, so the bot can check "is this already known" without a GitHub login. Public data, refreshed by
-- the owner's tooling (`node tools/reports.mjs support titles`), never written by the Worker.
CREATE TABLE IF NOT EXISTS issue_titles (
  n INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  updated INTEGER NOT NULL
);
