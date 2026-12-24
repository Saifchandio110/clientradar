-- Reference copy of the LIVE D1 schema, exported from the Cloudflare console on 2026-12-16.
-- NOT a migration. Used by tests so they run against the real table shapes.
-- posts has extra columns (platform, guild_*, channel_*, author_id, checked_at) and
-- discord_* tables exist from a removed Discord feature. They are kept as-is: nothing is dropped.
CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, custom_name TEXT, platform TEXT, browser TEXT, installed INTEGER NOT NULL DEFAULT 0, country TEXT, region TEXT, city TEXT, timezone TEXT, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, opens INTEGER NOT NULL DEFAULT 1);
CREATE TABLE discord_channels (channel_id TEXT PRIMARY KEY, guild_id TEXT, guild_name TEXT, channel_name TEXT, last_message_id TEXT, status TEXT NOT NULL DEFAULT 'new', last_error TEXT, fail_count INTEGER NOT NULL DEFAULT 0, last_checked_at TEXT, last_ok_at TEXT, created_at TEXT NOT NULL);
CREATE TABLE discord_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL, channels_checked INTEGER NOT NULL DEFAULT 0, messages_seen INTEGER NOT NULL DEFAULT 0, new_matches INTEGER NOT NULL DEFAULT 0, removed INTEGER NOT NULL DEFAULT 0, error TEXT);
CREATE INDEX idx_devices_last_seen ON devices(last_seen);
CREATE TABLE posts (id INTEGER PRIMARY KEY AUTOINCREMENT, uri TEXT NOT NULL UNIQUE, author_handle TEXT NOT NULL, author_name TEXT, text TEXT NOT NULL, url TEXT, created_at TEXT, detected_at TEXT NOT NULL, intent TEXT NOT NULL, score INTEGER NOT NULL, category TEXT, reasons TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0, is_saved INTEGER NOT NULL DEFAULT 0, notified INTEGER NOT NULL DEFAULT 0, platform TEXT NOT NULL DEFAULT 'bluesky', guild_id TEXT, guild_name TEXT, channel_id TEXT, channel_name TEXT, author_id TEXT, checked_at TEXT);
CREATE INDEX idx_posts_author ON posts(author_id);
CREATE INDEX idx_posts_detected ON posts(detected_at);
CREATE INDEX idx_posts_intent_score ON posts(intent, score);
CREATE INDEX idx_posts_platform ON posts(platform, detected_at);
CREATE INDEX idx_posts_read ON posts(is_read);
CREATE TABLE push_subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE scan_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL, queries_run INTEGER NOT NULL DEFAULT 0, posts_seen INTEGER NOT NULL DEFAULT 0, new_matches INTEGER NOT NULL DEFAULT 0, error TEXT);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
