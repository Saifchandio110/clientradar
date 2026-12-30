import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { scorePost, DEFAULT_KEYWORDS, DEFAULT_EXCLUDED, DEFAULT_MIN_SCORE, detectCategory } from "../src/scoring.js";

const cfg = { keywords: DEFAULT_KEYWORDS, excluded: DEFAULT_EXCLUDED, minScore: DEFAULT_MIN_SCORE };
const fixture = JSON.parse(readFileSync(new URL("./fixtures/real-leads.json", import.meta.url), "utf8"));

test("user-provided creative buyer examples remain discoverable", () => {
  const buyers = fixture.posts.filter(p => p.expected === "CREATIVE_BUYER");
  assert.ok(buyers.length >= 15, "fixture should contain a meaningful creative-buyer sample");
  for (const post of buyers) {
    const result = scorePost(post.text, cfg, { author_name: "", is_reply: false });
    assert.equal(result.role, "buyer", post.id + " must be classified as a buyer");
    assert.equal(result.skip, false, post.id + " must remain eligible for the feed");
    assert.notEqual(result.intent, "low", post.id + " should remain discoverable; got " + result.score + " (" + result.reasons.join(", ") + ")");
  }
});

test("sellers, discussion, irrelevant posts and uncertain requests stay below buyer threshold", () => {
  const nonBuyers = fixture.posts.filter(p => p.expected !== "CREATIVE_BUYER");
  for (const post of nonBuyers) {
    const result = scorePost(post.text, cfg, { author_name: "", is_reply: false });
    assert.ok(result.skip || result.score < cfg.minScore, post.id + " must stay out of the buyer feed; got " + result.score + " (" + result.reasons.join(", ") + ")");
    assert.equal(result.intent, "low", post.id + " should not be promoted as a buyer; got " + result.score + " (" + result.reasons.join(", ") + ")");
  }
});

test("tech service requests receive buyer intent and useful categories", () => {
  const cases = [
    ["can anyone recommend a good web developer for a small shop site? happy to pay", "Web development"],
    ["hiring a freelance developer to build a booking app, paid gig, DM me", "App and software development"],
    ["my friend needs someone to build her portfolio website, any suggestions?", "Web development"]
  ];
  for (const [text, category] of cases) {
    const result = scorePost(text, cfg, { author_name: "", is_reply: false });
    assert.ok(result.intent === "medium" || result.intent === "high", text + " should qualify as a tech buyer");
    assert.equal(result.category, category);
  }
});

test("sarcasm and irrelevant product/music searches are not HIGH leads", () => {
  const cases = [
    "Looking for an artist who can draw hands. Anyone? Anyone? lmao nobody can",
    "Need an illustrator to explain why my code works. Please. I'm begging. Paid in exposure.",
    "Looking for a designer jacket under $200, any recommendations?",
    "looking for an artist to listen to on spotify, recs? will pay in vibes"
  ];
  for (const text of cases) {
    const result = scorePost(text, cfg, { author_name: "", is_reply: false });
    assert.equal(result.intent, "low", text + " should be filtered");
  }
});

test("tech discovery phrases are included in the default scan keywords", () => {
  assert.ok(DEFAULT_KEYWORDS.includes("looking for a web developer"));
  assert.ok(DEFAULT_KEYWORDS.includes("need someone to build a website"));
  assert.ok(DEFAULT_KEYWORDS.includes("looking for an app developer"));
});

test("a project reference link does not erase a real website-build request", () => {
  const text = "Need someone to build a website for my small shop. Project references: https://example.com";
  const result = scorePost(text, cfg, { author_name: "", is_reply: false });
  assert.equal(result.intent, "medium");
  assert.equal(result.category, "Web development");
});

test("tech categories are distinguished from illustration", () => {
  assert.equal(detectCategory("Need a web developer for a business website"), "Web development");
  assert.equal(detectCategory("Hiring an app developer for booking software"), "App and software development");
  assert.equal(detectCategory("Need a UI/UX designer for a mobile app"), "UI/UX design");
});

test("feed category filter includes every category produced by the scoring engine", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const categories = [
    "Character art", "Illustration", "Logo and branding", "Book cover",
    "Graphic design", "Web development", "App and software development",
    "UI/UX design", "Other"
  ];
  const declaration = app.match(/const CATS = \[(.*?)\];/s);
  assert.ok(declaration, "public feed should define its category options");
  for (const category of categories) {
    assert.ok(declaration[1].includes(JSON.stringify(category)), "feed filter is missing " + category);
  }
});
