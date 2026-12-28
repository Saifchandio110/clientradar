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

test("preserves intentionally custom keyword lists without silently expanding scan count", () => {
  const custom = ["my custom phrase", "another phrase"];
  assert.deepEqual(mergeKeywords(custom), custom);
});

test("upgrades a legacy default-based keyword list while preserving custom phrases", () => {
  const legacy = DEFAULT_KEYWORDS.filter((x) => ![
    "furry artists", "furry artist", "furry art commission", "furry artist commission",
    "ref sheet commission", "character reference sheet", "character ref sheet",
    "fursona reference sheet", "looking for furry artist",
    "anyone know any furry artists", "need a fursona ref sheet"
  ].includes(x));
  const merged = mergeKeywords([...legacy, "my custom phrase"]);
  assert.ok(merged.includes("my custom phrase"));
  assert.ok(merged.includes("ref sheet commission"));
  assert.ok(merged.includes("anyone know any furry artists"));
  assert.equal(new Set(merged.map((x) => x.toLowerCase())).size, merged.length);
});

test("default discovery bank includes the reported natural-language phrases", () => {
  assert.ok(DEFAULT_KEYWORDS.includes("anyone know any furry artists"));
  assert.ok(DEFAULT_KEYWORDS.includes("ref sheet commission"));
});
