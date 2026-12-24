import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./helpers/d1.js";
import { runScan } from "../src/guarded-scan.js";
import { acquireLock } from "../src/lock.js";

test("manual/cron scan is skipped (not failed) while another scan holds the lock", async () => {
  const db = makeDb();
  await acquireLock(db, "scan", 4 * 60000);
  const r = await runScan({ DB: db });
  assert.equal(r.status, "ok");           // keeps the existing UI message working
  assert.equal(r.skipped, true);
  assert.equal(r.newlySaved, 0);
  const runs = (await db.prepare("SELECT COUNT(*) AS n FROM scan_runs").first()).n;
  assert.equal(runs, 0);                  // no noise row written
});
test("scan releases its lock when it finishes, even if login fails", async () => {
  const db = makeDb();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
  try {
    const r = await runScan({ DB: db, BSKY_IDENTIFIER: "x", BSKY_APP_PASSWORD: "y" });
    assert.equal(r.status, "error");
    assert.equal((await acquireLock(db, "scan", 1000)).acquired, true);
  } finally { globalThis.fetch = realFetch; }
});
