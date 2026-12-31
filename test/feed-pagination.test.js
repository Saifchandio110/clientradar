import test from "node:test";
import assert from "node:assert/strict";
import { parsePostCursor } from "../src/index.js";

test("accepts a valid stable feed cursor", () => {
  const url = new URL("https://clientradar.example/api/posts?beforeCreatedAt=2026-12-30T10%3A00%3A00.000Z&beforeId=42");
  assert.deepEqual(parsePostCursor(url), { createdAt: "2026-12-30T10:00:00.000Z", id: 42 });
});

test("ignores a cursor when either field is missing", () => {
  assert.equal(parsePostCursor(new URL("https://clientradar.example/api/posts?beforeId=42")), null);
  assert.equal(parsePostCursor(new URL("https://clientradar.example/api/posts?beforeCreatedAt=2026-12-30T10%3A00%3A00.000Z")), null);
});

test("rejects malformed dates and unsafe identifiers", () => {
  assert.equal(parsePostCursor(new URL("https://clientradar.example/api/posts?beforeCreatedAt=nope&beforeId=42")), null);
  assert.equal(parsePostCursor(new URL("https://clientradar.example/api/posts?beforeCreatedAt=2026-12-30T10%3A00%3A00.000Z&beforeId=-1")), null);
  assert.equal(parsePostCursor(new URL("https://clientradar.example/api/posts?beforeCreatedAt=2026-12-30T10%3A00%3A00.000Z&beforeId=9007199254740992")), null);
});
