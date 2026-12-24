import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./helpers/d1.js";
import { acquireLock, releaseLock } from "../src/lock.js";

test("second scan cannot start while the first holds the lock", async () => {
  const db = makeDb();
  const a = await acquireLock(db, "scan", 60000, 1000);
  const b = await acquireLock(db, "scan", 60000, 2000);
  assert.equal(a.acquired, true);
  assert.equal(b.acquired, false);
});
test("lock can be taken again after release", async () => {
  const db = makeDb();
  const a = await acquireLock(db, "scan", 60000, 1000);
  await releaseLock(db, "scan", a.token);
  assert.equal((await acquireLock(db, "scan", 60000, 2000)).acquired, true);
});
test("a crashed scan's lock expires by itself", async () => {
  const db = makeDb();
  await acquireLock(db, "scan", 60000, 1000);
  assert.equal((await acquireLock(db, "scan", 60000, 1000 + 61000)).acquired, true);
});
test("an old holder cannot release a newer holder's lock", async () => {
  const db = makeDb();
  const a = await acquireLock(db, "scan", 1000, 1000);
  const b = await acquireLock(db, "scan", 60000, 5000);
  await releaseLock(db, "scan", a.token);
  assert.equal(b.acquired, true);
  assert.equal((await acquireLock(db, "scan", 60000, 6000)).acquired, false);
});
