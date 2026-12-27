import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeDb } from "./helpers/d1.js";

const mig = (f) => readFileSync(new URL("../migrations/" + f, import.meta.url), "utf8");

test("migrations 0001+0002 run cleanly on the LIVE schema and change nothing", async () => {
  const db = makeDb();
  await db.prepare("INSERT INTO posts (uri, author_handle, text, detected_at, intent, score, reasons) VALUES ('at://x/1','a','hi','2026-01-01','high',9,'[]')").run();
  const before = db._sqlite.prepare("SELECT sql FROM sqlite_master ORDER BY name").all();
  db._sqlite.exec(mig("0001_init.sql"));
  db._sqlite.exec(mig("0002_baseline_idempotent.sql"));
  const after = db._sqlite.prepare("SELECT sql FROM sqlite_master ORDER BY name").all();
  assert.deepEqual(after, before);
  assert.equal(db._sqlite.prepare("SELECT COUNT(*) AS n FROM posts").get().n, 1);
});
test("a FRESH database gets every table the code needs", async () => {
  const db = makeDb({ files: ["migrations/0001_init.sql", "migrations/0002_baseline_idempotent.sql"] });
  const names = db._sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  for (const t of ["posts", "scan_runs", "settings", "devices", "push_subscriptions"]) assert.ok(names.includes(t), t);
});
test("existing post insert (as scan.js does it) works on the live schema", async () => {
  const db = makeDb();
  const sql = "INSERT INTO posts (uri, author_handle, author_name, text, url, created_at, detected_at, intent, score, category, reasons) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) ON CONFLICT(uri) DO NOTHING";
  const r = await db.prepare(sql).bind("at://x/2", "h", "n", "t", "u", "c", "d", "high", 8, "cat", "[]").run();
  assert.equal(r.meta.changes, 1);
});
