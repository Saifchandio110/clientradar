import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./helpers/d1.js";
import { pruneScanRuns } from "../src/maintenance.js";

const DAY = 24 * 3600000;
async function addRun(db, iso, status) { await db.prepare("INSERT INTO scan_runs (started_at, status) VALUES (?1, ?2)").bind(iso, status).run(); }

test("prunes old scan runs but keeps the latest ok and latest error", async () => {
  const db = makeDb();
  const now = Date.parse("2026-12-16T12:00:00Z");
  await addRun(db, new Date(now - 10 * DAY).toISOString(), "ok");      // old, but latest ok -> kept
  await addRun(db, new Date(now - 9 * DAY).toISOString(), "error");   // old, latest error -> kept
  await addRun(db, new Date(now - 8 * DAY).toISOString(), "ok");      
  await addRun(db, new Date(now - 1 * DAY).toISOString(), "ok");      // recent -> kept
  // latest ok is the 1-day-old row, so the two older ok rows go; the only error row is kept.
  const r = await pruneScanRuns(db, now);
  assert.equal(r.pruned, 2);
  const left = (await db.prepare("SELECT status FROM scan_runs ORDER BY id").all()).results.map((x) => x.status);
  assert.deepEqual(left, ["error", "ok"]);
});
test("runs at most once an hour", async () => {
  const db = makeDb();
  const now = Date.parse("2026-12-16T12:00:00Z");
  await pruneScanRuns(db, now);
  assert.equal((await pruneScanRuns(db, now + 60000)).skipped, true);
  assert.equal((await pruneScanRuns(db, now + 3600001)).skipped, false);
});
