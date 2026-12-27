-- ContainerLog D1 schema (SQLite). Ported from the Replit Postgres schema in lib/db/src/schema.
-- Dates are 'YYYY-MM-DD' text; timestamps are ISO 8601 text in UTC.

CREATE TABLE IF NOT EXISTS households (
  household_id TEXT PRIMARY KEY,
  household_username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS containers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL REFERENCES households(household_id) ON DELETE CASCADE,
  sticker_id TEXT NOT NULL,
  contents TEXT,
  photo TEXT,
  expiry_date TEXT,
  reminder_days INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS containers_household_sticker_idx ON containers(household_id, sticker_id);

CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL REFERENCES households(household_id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS history_household_text_idx ON history(household_id, text);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL REFERENCES households(household_id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_id INTEGER NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
  container_id INTEGER NOT NULL REFERENCES containers(id) ON DELETE CASCADE,
  expiry_date TEXT NOT NULL,
  reminder_days INTEGER NOT NULL,
  sent_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS notification_delivery_once_idx
  ON notification_deliveries(subscription_id, container_id, expiry_date, reminder_days);
