-- The §12.1 schema, a frozen interface: 1.x adds tables, columns and indexes, never renames or drops
-- them (§16.4). Then the indexes and counters of the Worker and newsletter tab, Database.

CREATE TABLE subscribers (
  id              TEXT PRIMARY KEY,          -- ULID
  email           TEXT NOT NULL UNIQUE,      -- trimmed, lower-cased
  status          TEXT NOT NULL CHECK (status IN
                    ('pending','active','unsubscribed','bounced','complained','erased')),
  source          TEXT NOT NULL,             -- 'form:/why-i-left/', 'import:substack', 'admin'
  topics          TEXT NOT NULL DEFAULT '[]',-- JSON array, reserved for topic lists
  provider        TEXT,                      -- 'resend', 'kit'
  provider_ref    TEXT,                      -- the contact id at that provider
  created_at      TEXT NOT NULL,             -- ISO 8601, UTC
  confirm_sent_at TEXT,                      -- null while a confirmation waits in the queue
  confirmed_at    TEXT,
  ended_at        TEXT,                      -- when it last left 'active'
  updated_at      TEXT NOT NULL
);
CREATE INDEX subscribers_status ON subscribers (status, id);

CREATE TABLE consent_events (
  id              INTEGER PRIMARY KEY,
  subscriber_id   TEXT NOT NULL REFERENCES subscribers(id),
  type            TEXT NOT NULL CHECK (type IN
                    ('requested','confirmed','withdrawn','imported','bounced','complained','erased')),
  notice_version  TEXT,                      -- see 7.5
  evidence        TEXT NOT NULL DEFAULT '{}',-- JSON: page, provider event id, import file
  at              TEXT NOT NULL
);

CREATE TABLE sends (
  key             TEXT PRIMARY KEY,          -- the outbox key, see 8.3
  kind            TEXT NOT NULL CHECK (kind IN ('issue','test')),
  post_id         TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('claimed','sent','failed','needs_attention')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  provider        TEXT NOT NULL,
  provider_ref    TEXT,
  recipients      INTEGER,
  cursor          TEXT,                      -- per-recipient sends: last subscriber id done
  error           TEXT,
  claimed_at      TEXT NOT NULL,
  sent_at         TEXT
);

CREATE TABLE counters     (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE rate_buckets (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE state        (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);

CREATE INDEX subscribers_confirm_queue ON subscribers (created_at) WHERE status = 'pending' AND confirm_sent_at IS NULL;
CREATE INDEX subscribers_unsynced ON subscribers (id) WHERE status = 'active' AND provider_ref IS NULL;
CREATE INDEX subscribers_pending_age ON subscribers (created_at) WHERE status = 'pending';
CREATE INDEX consent_events_subscriber ON consent_events (subscriber_id, id);
CREATE INDEX sends_status ON sends (status, claimed_at);
CREATE INDEX sends_kind ON sends (kind, claimed_at);
INSERT INTO counters (name, value) VALUES
  ('status:pending', 0), ('status:active', 0), ('status:unsubscribed', 0),
  ('status:bounced', 0), ('status:complained', 0), ('status:erased', 0);
