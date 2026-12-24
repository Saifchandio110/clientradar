-- Phase 0: make a FRESH database match what the code needs, without touching the live one.
-- Every statement is IF NOT EXISTS, so running this on the existing database changes nothing.
-- (The extra columns/tables that exist live from the removed Discord feature are intentionally NOT recreated.)
CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, custom_name TEXT, platform TEXT, browser TEXT, installed INTEGER NOT NULL DEFAULT 0, country TEXT, region TEXT, city TEXT, timezone TEXT, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, opens INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS idx_devices_last_seen ON devices(last_seen);
CREATE TABLE IF NOT EXISTS push_subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT NOT NULL);
