import test from "node:test";
import assert from "node:assert/strict";
import { scorePost, DEFAULT_KEYWORDS, mergeKeywords } from "../src/scoring.js";

const cfg = { excluded: [], minScore: 4 };

test("detects a furry reference-sheet commission recommendation request", () => {
  const post = "anyone know any furry artists who would wanna do a ref sheet commission";
  const result = scorePost(post, cfg, { author_name: "allie!!" });
  assert.equal(result.skip, false);
  assert.equal(result.intent, "high");
  assert.equal(result.category, "Furry art");
  assert.ok(result.score >= 7);
});

test("keeps user keywords and adds new defaults without duplicates", () => {
  const merged = mergeKeywords(["my custom phrase", "FURRY ARTISTS"]);
  assert.ok(merged.includes("my custom phrase"));
  assert.ok(merged.includes("FURRY ARTISTS"));
  assert.ok(merged.some((x) => x === "ref sheet commission"));
  assert.equal(new Set(merged.map((x) => x.toLowerCase())).size, merged.length);
  assert.ok(DEFAULT_KEYWORDS.includes("anyone know any furry artists"));
});
