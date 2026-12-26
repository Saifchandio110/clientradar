// CHARACTERIZATION: freezes what scorePost does TODAY. Step 1 does not change scoring.
// Entries marked KNOWN_WRONG are mistakes the audit found; they are frozen on purpose so a later,
// deliberate classifier change shows up as a visible test diff instead of a silent shift.
import test from "node:test";
import assert from "node:assert/strict";
import { scorePost, DEFAULT_KEYWORDS, DEFAULT_EXCLUDED, DEFAULT_MIN_SCORE } from "../../src/scoring.js";

const cfg = { keywords: DEFAULT_KEYWORDS, excluded: DEFAULT_EXCLUDED, minScore: DEFAULT_MIN_SCORE };
// [label, text, expected intent, expected score, known wrong?]  (all synthetic, written by us, not real posts)
const CASES = [
  ["real: book cover + budget", "Looking for an illustrator to design my book cover, budget around $300. DM me your portfolio!", "high", 11, false],
  ["real: logo designer recs", "Need a logo designer for my small bakery, anyone have recs?", "medium", 6, false],
  ["MISS web dev recs", "can anyone recommend a good web developer for a small shop site? happy to pay", "low", 3, "KNOWN_WRONG: real tech buyer dropped"],
  ["MISS freelance dev gig", "hiring a freelance developer to build a booking app, paid gig, DM me", "low", 2, "KNOWN_WRONG: real tech buyer dropped"],
  ["MISS portfolio site", "my friend needs someone to build her portfolio website, any suggestions?", "low", 0, "KNOWN_WRONG: real tech buyer dropped"],
  ["sarcasm: draw hands", "Looking for an artist who can draw hands. Anyone? Anyone? lmao nobody can", "medium", 5, "KNOWN_WRONG: joke becomes lead"],
  ["sarcasm: exposure", "Need an illustrator to explain why my code works. Please. I'm begging. Paid in exposure.", "high", 7, "KNOWN_WRONG: joke becomes HIGH"],
  ["irrelevant: designer jacket", "Looking for a designer jacket under $200, any recommendations?", "high", 7, "KNOWN_WRONG: not a service"],
  ["irrelevant: tattoo artist", "Need a good tattoo artist in Austin. Budget $400. Recs?", "high", 7, "KNOWN_WRONG: not digital art"],
  ["irrelevant: spotify artist", "looking for an artist to listen to on spotify, recs? will pay in vibes", "high", 7, "KNOWN_WRONG: music"],
  ["seller: commissions open", "Commissions open! DM for prices, pixel art and animation", null, null, false],
  ["news/opinion", "the company hired an artist and then used AI anyway, outrage is justified", "low", -11, false]
];

for (const [label, text, intent, score, wrong] of CASES) {
  test("scorePost frozen: " + label + (wrong ? " [" + wrong + "]" : ""), () => {
    const s = scorePost(text, cfg, { author_name: "", is_reply: false });
    if (intent === null) { assert.equal(s.skip, true); return; }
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
