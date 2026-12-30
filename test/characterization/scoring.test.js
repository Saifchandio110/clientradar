// REGRESSION: records the intended Step 2 scoring behavior for known buyer and false-positive cases.
// These examples are synthetic; the separate fixture suite covers the user's supplied sample.
import test from "node:test";
import assert from "node:assert/strict";
import { scorePost, DEFAULT_KEYWORDS, DEFAULT_EXCLUDED, DEFAULT_MIN_SCORE } from "../../src/scoring.js";

const cfg = { keywords: DEFAULT_KEYWORDS, excluded: DEFAULT_EXCLUDED, minScore: DEFAULT_MIN_SCORE };
// [label, text, expected intent, expected score, known wrong?]  (all synthetic, written by us, not real posts)
const CASES = [
  ["real: book cover + budget", "Looking for an illustrator to design my book cover, budget around $300. DM me your portfolio!", "high", 11, false],
  ["real: logo designer recs", "Need a logo designer for my small bakery, anyone have recs?", "medium", 6, false],
  ["FIXED web dev recs", "can anyone recommend a good web developer for a small shop site? happy to pay", "high", 8, false],
  ["FIXED freelance dev gig", "hiring a freelance developer to build a booking app, paid gig, DM me", "high", 13, false],
  ["FIXED portfolio site", "my friend needs someone to build her portfolio website, any suggestions?", "medium", 4, false],
  ["FIXED sarcasm: draw hands", "Looking for an artist who can draw hands. Anyone? Anyone? lmao nobody can", "low", -5, false],
  ["FIXED sarcasm: exposure", "Need an illustrator to explain why my code works. Please. I'm begging. Paid in exposure.", "low", -3, false],
  ["FIXED irrelevant: designer jacket", "Looking for a designer jacket under $200, any recommendations?", "low", -3, false],
  ["FIXED irrelevant: tattoo service", "Need a good tattoo artist in Austin. Budget $400. Recs?", "low", -3, false],
  ["FIXED irrelevant: spotify artist", "looking for an artist to listen to on spotify, recs? will pay in vibes", "low", -3, false],
  ["seller: commissions open", "Commissions open! DM for prices, pixel art and animation", null, null, false],
  ["news/opinion", "the company hired an artist and then used AI anyway, outrage is justified", "low", null, false]
];

for (const [label, text, intent, score, wrong] of CASES) {
  test("scorePost frozen: " + label + (wrong ? " [" + wrong + "]" : ""), () => {
    const s = scorePost(text, cfg, { author_name: "", is_reply: false });
    if (intent === null) { assert.equal(s.skip, true); return; }
    // Low-intent historical examples must stay below the feed threshold.
    if (intent === "low") { assert.equal(s.intent, "low"); if (score !== null) assert.equal(s.score, score); else assert.ok(s.score < cfg.minScore); return; }
    assert.equal(s.skip, false);
    assert.equal(s.intent, intent);
    assert.equal(s.score, score);
  });
}
test("replies are penalised by 5 (frozen)", () => {
  const a = scorePost(CASES[0][1], cfg, { is_reply: false }).score;
  const b = scorePost(CASES[0][1], cfg, { is_reply: true }).score;
  assert.equal(a - b, 5);
});
test("author display name advertising commissions is skipped (frozen)", () => {
  assert.equal(scorePost(CASES[0][1], cfg, { author_name: "Mia | comms open" }).skip, true);
});
