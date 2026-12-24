// Tiny lease lock stored in the settings table, so two scans (cron + manual) cannot run at once.
// The claim is ONE atomic SQL statement; a lock that is never released expires by itself.
export async function acquireLock(db, name, ttlMs, nowMs) {
  const now = nowMs == null ? Date.now() : nowMs;
  const token = String(now + ttlMs);
  const r = await db.prepare(
    "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(settings.value AS INTEGER) < ?3"
  ).bind("lock:" + name, token, now).run();
  return { acquired: !!(r.meta && r.meta.changes), token: token };
}

export async function releaseLock(db, name, token) {
  // Only release our own lease; if it expired and someone else took it, leave theirs alone.
  await db.prepare("UPDATE settings SET value = '0' WHERE key = ?1 AND value = ?2").bind("lock:" + name, token).run();
}
