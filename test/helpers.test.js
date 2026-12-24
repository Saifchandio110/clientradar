import test from "node:test";
import assert from "node:assert/strict";
import { makeDb, normalizeParams } from "./helpers/d1.js";

test("helper maps ?N placeholders like D1 (order, reuse, gaps)", () => {
  assert.deepEqual(normalizeParams("SELECT ?2, ?1, ?2", ["a", "b"]), { sql: "SELECT ?, ?, ?", args: ["b", "a", "b"] });
  assert.deepEqual(normalizeParams("SELECT ?", [5]), { sql: "SELECT ?", args: [5] });
});
test("helper rejects a placeholder with no bound value (like D1 would)", () => {
  assert.throws(() => normalizeParams("SELECT ?3", ["a"]), /no bound value/);
});
test("batch applies every statement and run() reports changes", async () => {
  const db = makeDb();
  const res = await db.batch([
    db.prepare("INSERT INTO settings (key, value) VALUES (?1, ?2)").bind("a", "1"),
    db.prepare("INSERT INTO settings (key, value) VALUES (?1, ?2)").bind("b", "2")
  ]);
  assert.equal(res.length, 2);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM settings").first()).n, 2);
});
