// Wraps the unchanged scanner (scan.js) with: one scan at a time, and old scan_runs cleanup.
import { runScan as runScanUnlocked } from "./scan.js";
import { acquireLock, releaseLock } from "./lock.js";
import { pruneScanRuns } from "./maintenance.js";

const SCAN_LOCK_TTL_MS = 4 * 60000;

export async function runScan(env) {
  const db = env.DB;
  const lock = await acquireLock(db, "scan", SCAN_LOCK_TTL_MS);
  if (!lock.acquired) {
    // Shaped like a normal OK result so the existing UI shows "0 new matches" instead of an error.
    return { status: "ok", skipped: true, reason: "Another scan is already running.", searches: 0, postsSeen: 0, uniquePosts: 0, newQualifying: 0, newlySaved: 0, leftForNextScan: 0, errors: [] };
  }
  try {
    const result = await runScanUnlocked(env);
    try { await pruneScanRuns(db); } catch (e) {}
    return result;
  } finally {
    try { await releaseLock(db, "scan", lock.token); } catch (e) {}
  }
}
