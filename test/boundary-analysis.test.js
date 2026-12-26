// ANALYSIS (pure arithmetic on simulated pages, not the scanner and not the live API).
//
// Question: after reading the K newest results of a window, can the scanner compute from the posts' own timestamps an
// exclusive `until` such that every UNREAD post is inside [since, until)? Bluesky filters since/until on its own timestamp
// (documented as "sortAt", which "may not match createdAt", exact definition not published). So the candidates are the
// post's createdAt (c), its indexedAt (i), the earlier of the two, or - adversarially - the later of the two.
//
// until is an UPPER bound that is EXCLUSIVE, so the safe direction is LARGER. For the real key F every unread post has
// F <= F_min(read), so any until > F_min(read) is safe, and the unknown F forces until to exceed the largest possible F_min.
//   until = Math.min(...)  -> too small whenever F is not the smallest candidate -> unread posts fall outside the window.
//   until = Math.max(minIndexed, minCreated, minSort) -> safe for sortAt / indexedAt / createdAt, NOT for "later of the two".
//   until = min over posts of max(c, i) -> safe for all four (and for any key between the earlier and the later of the two),
//   but it can fail to move backwards when the skew is larger than the time one page covers, so the window cannot shrink.
// Conclusion used by the scanner: no rule based on post timestamps is both safe and guaranteed to make progress, so the
// scanner does not use one. It cuts the unread TIME WINDOW in two and re-reads (see scan-gaps-rotation / scan-timestamps tests).
import test from "node:test";
import assert from "node:assert/strict";
import { lcg } from "./helpers/bsky.js";

const MODELS = { sortAt: (p) => Math.min(p.c, p.i), indexedAt: (p) => p.i, createdAt: (p) => p.c, later: (p) => Math.max(p.c, p.i) };
const mins = (P) => [Math.min(...P.map((p) => p.i)), Math.min(...P.map((p) => p.c)), Math.min(...P.map((p) => Math.min(p.c, p.i)))];
const RULES = {
  minOfThree: (P) => Math.min(...mins(P)),
  maxOfThree: (P) => Math.max(...mins(P)),
  minOverPostsOfMax: (P) => Math.min(...P.map((p) => Math.max(p.c, p.i)))
};
function lossCounts(trials, seed) {
  const rnd = lcg(seed), out = {};
  for (const r in RULES) { out[r] = {}; for (const m in MODELS) out[r][m] = 0; }
  for (let t = 0; t < trials; t++) {
    const n = 5 + Math.floor(rnd() * 30), spread = rnd() < .5 ? 3 : 40, skew = rnd() < .5 ? 0.5 : 20;
    const all = Array.from({ length: 400 }, (_, k) => { const base = 1000 - k * (spread / 400) * 5, lag = Math.abs((rnd() * 2 - 1) * skew); return rnd() < .5 ? { c: base, i: base + lag } : { c: base + lag, i: base }; });
    for (const m in MODELS) {
      const F = MODELS[m], sorted = all.slice().sort((a, b) => F(b) - F(a)), read = sorted.slice(0, n), unread = sorted.slice(n);
      for (const r in RULES) if (unread.some((u) => !(F(u) < RULES[r](read) + 1e-9))) out[r][m]++;
    }
  }
  return out;
}

test("[ANALYSIS] the reviewer's example: oldest indexedAt (10:00) and oldest createdAt (10:30) belong to different posts", () => {
  const page = [{ c: 10.5, i: 12 }, { c: 12, i: 10 }, { c: 13, i: 13 }];
  assert.equal(RULES.minOfThree(page), 10);           // too early for a server that filters on createdAt (F_min 10.5) or on the later of the two (12)
  assert.equal(RULES.maxOfThree(page), 10.5);         // covers indexedAt/createdAt/sortAt, not the later-of-two key (F_min 12)
  assert.equal(RULES.minOverPostsOfMax(page), 12);    // covers all four
  // concretely, on a server that filters on createdAt the read posts have createdAt 10.5, 12, 13, so an unread post may have createdAt 10.4
  const unread = { c: 10.4, i: 10.4 };
  assert.ok(MODELS.createdAt(unread) <= 10.5);                                        // it is genuinely unread on that server
  assert.ok(!(MODELS.createdAt(unread) < RULES.minOfThree(page)), "Math.min puts the window end at 10.0: this post falls OUTSIDE it and would be lost");
  assert.ok(MODELS.createdAt(unread) < RULES.maxOfThree(page), "Math.max puts the window end at 10.5: this post is inside");
});
test("[ANALYSIS] Math.min is NOT safe: it loses unread posts under indexedAt, createdAt and later-of-two (random simulated pages)", () => {
  const c = lossCounts(1500, 7);
  assert.equal(c.minOfThree.sortAt, 0);
  for (const m of ["indexedAt", "createdAt", "later"]) assert.ok(c.minOfThree[m] > 500, "minOfThree " + m + ": " + c.minOfThree[m] + " of 1500 trials lost posts");
});
test("[ANALYSIS] Math.max of the three minima is safe for the three documented keys but not for later-of-two", () => {
  const c = lossCounts(1500, 7);
  for (const m of ["sortAt", "indexedAt", "createdAt"]) assert.equal(c.maxOfThree[m], 0, m);
  assert.ok(c.maxOfThree.later > 500, "later: " + c.maxOfThree.later);
});
test("[ANALYSIS] min over posts of max(createdAt, indexedAt) is safe for all four keys", () => {
  const c = lossCounts(1500, 7);
  for (const m in MODELS) assert.equal(c.minOverPostsOfMax[m], 0, m);
});
test("[ANALYSIS] but no timestamp rule can both be safe and always move backwards: when the skew exceeds the time one page covers, the safe bound does not shrink", () => {
  // 100 posts in 10 minutes (page span), every post indexed 3 hours after it was created.
  const read = Array.from({ length: 100 }, (_, k) => ({ c: 1000 - k * 0.1, i: 1000 - k * 0.1 + 180 }));
  const previousUntil = 1000 + 5;                                           // window [.., 1005) was just read
  const safe = RULES.minOverPostsOfMax(read);                               // safe bound for any key between c and i
  assert.ok(safe >= previousUntil, "safe bound " + safe + " is not below the window just read (" + previousUntil + "): no progress");
  assert.ok(RULES.maxOfThree(read) >= previousUntil, "the max-of-three rule does not move backwards here either");
  assert.ok(RULES.minOfThree(read) < previousUntil);                        // only the unsafe rule would move; it is the one that loses posts
});
