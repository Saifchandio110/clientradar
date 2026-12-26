import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const data = JSON.parse(readFileSync(new URL("./fixtures/real-leads.json", import.meta.url), "utf8"));
const CATS = ["CREATIVE_BUYER", "TECH_BUYER", "SELLER", "GENERAL_DISCUSSION", "IRRELEVANT", "UNCERTAIN"];

test("real-leads fixture entries are well formed (text verbatim, valid category, unique id)", () => {
  const ids = new Set();
  for (const p of data.posts) {
    assert.ok(p.id && !ids.has(p.id), "unique id"); ids.add(p.id);
    assert.ok(typeof p.text === "string" && p.text.trim().length > 0, p.id + ": text must be the original post text");
    assert.ok(CATS.includes(p.expected), p.id + ": expected must be one of " + CATS.join(", "));
  }
});
test("all 33 real leads are loaded", { todo: "the real posts have not yet been transferred into the repository fixture" }, () => {
  assert.equal(data.posts.length, data.expected_count);
});
