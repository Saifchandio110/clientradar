# Phase 0 (foundation): what changed

Nothing outbound. No publishing. No UI change. Existing features untouched.

## Changed existing files
- `src/scan.js`: UNCHANGED.
- `src/index.js`: imports `runScan` from `guarded-scan.js` instead of `scan.js` (cron and manual scans both go through it), plus one new route, `GET /api/capabilities` (admin token required).

## New files
- `src/guarded-scan.js`: wraps the unchanged scanner with the lock and the scan_runs cleanup.
- `src/lock.js`: atomic lease lock in `settings`; stops cron + manual scans overlapping (double notifications).
- `src/maintenance.js`: prunes `scan_runs` older than 3 days (keeps latest ok + latest error), at most hourly.
- `src/integrations/bluesky.js`: read-only helpers (training replies, original post, outreach login check). Cannot post.
- `src/capabilities.js`: backs `/api/capabilities`.
- `migrations/0002_baseline_idempotent.sql`: IF NOT EXISTS for `devices` / `push_subscriptions`; changes nothing on the live DB.
- `docs/live-schema.sql`: reference copy of the live schema (used by tests).
- `package.json`, `test/*`: 15 tests (`npm test`, Node 22+, no dependencies).

## Deploy
1. Review/merge the PR into `main` (your Worker deploys from `main`).
2. Optional, for the outreach check: add Worker secrets `OUTREACH_BSKY_IDENTIFIER` and `OUTREACH_BSKY_APP_PASSWORD` (new app password, DM access off). Do not put them in code or D1.
3. Run `GET /api/capabilities` with your `x-admin-token` header and send me the JSON.
4. Do NOT run `wrangler d1 migrations apply` blindly; it is safe (all IF NOT EXISTS) but not required.

## Rollback
Revert the merge commit on `main` (or redeploy the previous version in the Cloudflare dashboard). No database change is needed: the only data written is two `settings` keys (`lock:scan`, `scan_runs_pruned_at`), which are harmless to leave. Deleted `scan_runs` rows older than 3 days are not restored (diagnostic history only).
