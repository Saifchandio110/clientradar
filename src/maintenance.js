// Keeps scan_runs from growing forever (a scan every minute is ~1,440 rows/day).
// Keeps the latest OK and latest ERROR run, because the dashboard shows both. Runs at most once an hour.
const KEEP_DAYS = 3;
const EVERY_MS = 3600000;

export async function pruneScanRuns(db, nowMs) {
  const now = nowMs == null ? Date.now() : nowMs;
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'scan_runs_pruned_at'").first();
  if (row && now - Number(row.value) < EVERY_MS) return { pruned: 0, skipped: true };
  const cutoff = new Date(now - KEEP_DAYS * 24 * 3600000).toISOString();
  const r = await db.prepare(
    "DELETE FROM scan_runs WHERE started_at < ?1 AND id NOT IN (SELECT MAX(id) FROM scan_runs WHERE status = 'ok' UNION SELECT MAX(id) FROM scan_runs WHERE status = 'error')"
  ).bind(cutoff).run();
  await db.prepare("INSERT INTO settings (key, value) VALUES ('scan_runs_pruned_at', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(String(now)).run();
  return { pruned: r.meta.changes || 0, skipped: false };
}
