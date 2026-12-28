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


import { classifyLeadRole } from "../src/scoring.js";

test("accepts explicit active buyer requests and recommendations", () => {
  for (const post of [
    "anyone know any furry artists who would wanna do a ref sheet commission",
    "I'm looking for an artist to make a new profile picture",
    "I need someone to build a website for my business",
    "Who takes commissions? I want to get a character sheet made"
  ]) {
    assert.equal(classifyLeadRole(post), "buyer", post);
    assert.equal(scorePost(post, cfg, { author_name: "user" }).skip, false, post);
  }
});

test("rejects seller advertisements even when they contain commission keywords", () => {
  for (const post of [
    "My commissions are open! DM me for prices",
    "I'm taking commissions for furry ref sheets",
    "Two commission slots available, portfolio in bio",
    "Commission me for a custom logo",
    "I offer custom character art"
  ]) {
    assert.equal(classifyLeadRole(post), "seller", post);
    assert.equal(scorePost(post, cfg, { author_name: "artist" }).skip, true, post);
  }
});

test("rejects completed purchases, showcases, and unclear commission chatter", () => {
  for (const post of [
    "Thank you for commissioning me!",
    "Here is my new character reference sheet",
    "I finally commissioned an artist last month",
    "Furry ref sheets are so cool"
  ]) {
    assert.equal(classifyLeadRole(post), "uncertain", post);
    assert.equal(scorePost(post, cfg, { author_name: "user" }).intent, "low", post);
  }
});

test("distinguishes a buyer asking who takes commissions from a seller taking commissions", () => {
  assert.equal(classifyLeadRole("Anyone taking commissions? I need a new avatar"), "buyer");
  assert.equal(classifyLeadRole("I'm taking commissions for avatars"), "seller");
});


test("accepts graphic-design buyers across common project wording", () => {
  for (const post of [
    "I need someone to design a poster for my event",
    "Looking for a graphic designer for social media banners",
    "Need a logo and business card for my new business",
    "Can anyone recommend a thumbnail designer?",
    "Looking to hire someone to make flyers",
    "Need a designer for Instagram posts"
  ]) {
    assert.equal(classifyLeadRole(post), "buyer", post);
    const result = scorePost(post, cfg, { author_name: "customer" });
    assert.equal(result.skip, false, post);
  }
});

test("rejects graphic designers advertising their own services", () => {
  for (const post of [
    "I make posters and banners, commissions open",
    "DM me for logo design prices",
    "Offering graphic design services",
    "My graphic design slots are available"
  ]) {
    assert.equal(classifyLeadRole(post), "seller", post);
    assert.equal(scorePost(post, cfg, { author_name: "designer" }).intent, "low", post);
  }
});

test("does not treat graphic-design showcases as buyer requests", () => {
  for (const post of [
    "Here's a poster I designed",
    "My latest logo design"
  ]) {
    assert.equal(classifyLeadRole(post), "uncertain", post);
    assert.equal(scorePost(post, cfg, { author_name: "designer" }).intent, "low", post);
  }
});
