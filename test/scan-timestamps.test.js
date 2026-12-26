// B3 completeness when createdAt and indexedAt differ, under every server timestamp behaviour we can imagine.
//
// SIMULATED, NOT LIVE. These tests run against a fake Bluesky built from the published searchPosts lexicon
// (since inclusive, until exclusive, newest first, "expected to use sortAt, which may not match createdAt").
// Bluesky does not define sortAt precisely and live behaviour has NOT been verified. The fake is therefore run under four
// server behaviours: filter/sort on sortAt (earlier of the two), on indexedAt, on createdAt, and on the LATER of the two
// (not suggested by the docs; included as an adversarial case). Passing here shows the scanner does not depend on which one
// is real; it does not prove how the live API behaves.
import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./helpers/d1.js";
import { runScan, deps } from "../src/scan.js";
import { installFetch, timedCorpus, lcg, LEAD_TEXT, seed, setting, ENV } from "./helpers/bsky.js";

const origSleep = deps.sleep;
test.beforeEach(() => { deps.sleep = async () => {}; });
test.afterEach(() => { deps.sleep = origSleep; });

const PH = "need an illustrator", MIN = 60000, FILL = "Artists are so talented";
const MODELS = ["sortAt", "indexedAt", "createdAt", "later"];
const URI = (i) => "at://did:plc:timed/app.bsky.feed.post/" + i;

// ----- scenarios: each returns entries newest-first by "true" time, with deliberately inconsistent createdAt / indexedAt -----
const SCENARIOS = {
  "created earlier than indexed": () => { const r = lcg(1), now = Date.now(); return Array.from({ length: 450 }, (_, k) => { const t = now - (k + 1) * MIN, lag = (5 + Math.floor(r() * 40)) * MIN; return { k, createdAt: t - lag, indexedAt: t }; }); },
  "created later than indexed": () => { const r = lcg(2), now = Date.now(); return Array.from({ length: 450 }, (_, k) => { const t = now - (k + 1) * MIN, lag = (5 + Math.floor(r() * 40)) * MIN; return { k, createdAt: t + lag, indexedAt: t }; }); },
  "mixed with 10h backdated and 6h future outliers": () => { const r = lcg(3), now = Date.now(); return Array.from({ length: 450 }, (_, k) => { const t = now - (k + 1) * MIN, lag = (5 + Math.floor(r() * 40)) * MIN; let c = t, i = t; if (k % 2) c = t - lag; else c = t + lag; if (k % 37 === 5) c = t - 10 * 3600000; if (k % 53 === 7) c = t + 6 * 3600000; return { k, createdAt: c, indexedAt: i }; }); },
  // the reviewer's case: the oldest createdAt and the oldest indexedAt belong to DIFFERENT posts, repeatedly
  "oldest createdAt and oldest indexedAt belong to different posts": () => { const now = Date.now(); return Array.from({ length: 450 }, (_, k) => { const t = now - (k + 1) * MIN; let c = t, i = t; if (k % 20 === 3) c = t - 3 * 3600000; if (k % 20 === 13) i = t + 3 * 3600000; return { k, createdAt: c, indexedAt: i }; }); },
  // five posts a minute and a 30-60 minute skew: the skew is larger than the time one page of 100 covers
  "skew larger than the time span of a page": () => { const r = lcg(4), now = Date.now(); return Array.from({ length: 900 }, (_, k) => { const t = now - (Math.floor(k / 5) + 1) * MIN, lag = (30 + Math.floor(r() * 30)) * MIN; return k % 2 ? { k, createdAt: t - lag, indexedAt: t } : { k, createdAt: t, indexedAt: t + lag }; }); },
  "every post has its own random skew in both directions (heavy tail)": () => { const r = lcg(5), now = Date.now(); return Array.from({ length: 700 }, (_, k) => { const t = now - (k + 1) * 20000; const skew = (x) => Math.floor((x < .8 ? x * 90 : x * x * 1500) * MIN); return { k, createdAt: t + (r() < .5 ? -1 : 1) * skew(r()), indexedAt: t + (r() < .5 ? -1 : 1) * skew(r()) }; }); },
  "dense: ten posts a minute": () => { const r = lcg(6), now = Date.now(); return Array.from({ length: 1200 }, (_, k) => { const t = now - (Math.floor(k / 10) + 1) * MIN; return { k, createdAt: t - Math.floor(r() * 20) * MIN, indexedAt: t + Math.floor(r() * 5) * MIN }; }); },
  "all timestamps equal": () => { const now = Date.now(); return Array.from({ length: 450 }, (_, k) => { const t = now - (k + 1) * MIN; return { k, createdAt: t, indexedAt: t }; }); }
};
const withLeads = (entries, every) => entries.map((e) => ({ ...e, text: (e.k % every === 0 || e.k === entries.length - 1) ? LEAD_TEXT : FILL }));

// After draining, no window may remain for any PAST time. The one allowed exception is a corpus where more than 200 posts sit at or
// after "now" on the server's own timestamp (possible only for the createdAt / later models with future-dated posts, and only because
// the test clock is frozen): the newest search is then permanently full, so a window over that always-full newest region stays queued.
const keyOf = (model) => (e) => model === "indexedAt" ? e.indexedAt : model === "createdAt" ? e.createdAt : model === "later" ? Math.max(e.createdAt, e.indexedAt) : Math.min(e.createdAt, e.indexedAt);
async function assertNothingOldPending(db, entries, model) {
  const left = Object.values(JSON.parse((await setting(db, "phrase_backfill")) || "{}")).flat();
  const F = keyOf(model), recent = entries.filter((e) => F(e) >= Date.now() - 15 * MIN).length;
  if (recent <= 200) { assert.deepEqual(left, [], "no window left pending"); return; }
  for (const [a] of left) assert.ok(Date.parse(a) >= Date.now() - 20 * MIN, "only the always-full newest region may stay queued, found a window from " + a);
}

async function runUntilDrained(db, corpus, maxScans) {
  const errors = [], reqs = [];
  for (let i = 0; i < maxScans; i++) {
    const f = installFetch({ search: (call) => corpus.search(call) });
    try { const r = await runScan(Object.assign({ DB: db }, ENV)); errors.push(...(r.errors || [])); reqs.push(f.searches().length); } finally { f.restore(); }
    if (i >= 1 && JSON.stringify(JSON.parse((await setting(db, "phrase_backfill")) || "{}")) === "{}") break;
  }
  return { errors, reqs };
}
const savedUris = async (db) => (await db.prepare("SELECT uri FROM posts").all()).results.map((r) => r.uri);

for (const [name, make] of Object.entries(SCENARIOS)) {
  for (const model of MODELS) {
    test("[SIMULATED] " + name + " | server filters on " + model + ": every lead is saved exactly once, nothing is skipped", async () => {
      const db = makeDB();
      await seed(db, { keywords: [PH] });
      const entries = withLeads(make(), 28);
      const expected = new Set(entries.filter((e) => e.text === LEAD_TEXT).map((e) => URI(e.k)));
      const { errors, reqs } = await runUntilDrained(db, timedCorpus(entries, model), 60);
      const saved = await savedUris(db);
      assert.equal(new Set(saved).size, saved.length, "no duplicates");
      assert.deepEqual(new Set(saved), expected, "exactly the leads, " + expected.size + " of them");
      await assertNothingOldPending(db, entries, model);
      assert.deepEqual(errors, [], "no scan reported a skipped window");
      assert.ok(Math.max(...reqs) <= 4, "request budget per scan stays bounded, saw " + Math.max(...reqs));
    });
  }
}
function makeDB() { return makeDb(); }

// randomized: 12 seeds, random density and skew, all four server behaviours, set equality
for (let seedNo = 1; seedNo <= 12; seedNo++) {
  test("[SIMULATED] fuzz seed " + seedNo + ": random density and skew, all four server behaviours", async () => {
    const r = lcg(1000 + seedNo), now = Date.now();
    const n = 300 + Math.floor(r() * 500), perMin = 1 + Math.floor(r() * 8), skewMax = Math.floor(r() * 180) + 1;
    const entries = Array.from({ length: n }, (_, k) => {
      const t = now - (Math.floor(k / perMin) + 1) * MIN;
      const a = Math.floor((r() * 2 - 1) * skewMax) * MIN, b = Math.floor((r() * 2 - 1) * skewMax) * MIN;
      return { k, createdAt: t + a, indexedAt: t + b, text: (k % 31 === 0 || k === n - 1) ? LEAD_TEXT : FILL };
    });
    const expected = new Set(entries.filter((e) => e.text === LEAD_TEXT).map((e) => URI(e.k)));
    for (const model of MODELS) {
      const db = makeDB(); await seed(db, { keywords: [PH] });
      const { errors } = await runUntilDrained(db, timedCorpus(entries, model), 80);
      const saved = await savedUris(db);
      assert.equal(new Set(saved).size, saved.length, model + ": no duplicates");
      assert.deepEqual(new Set(saved), expected, model + ": every lead, n=" + n + " perMin=" + perMin + " skew=" + skewMax);
      assert.deepEqual(errors, [], model + ": no skipped window");
    }
  });
}

test("[SIMULATED] documented limit: more than 100 posts inside one 10-second slice cannot be separated by time, and that is reported", async () => {
  const now = Date.now(), entries = [];
  for (let k = 0; k < 450; k++) entries.push({ k, createdAt: now - (k + 1) * MIN, indexedAt: now - (k + 1) * MIN, text: k % 28 === 0 ? LEAD_TEXT : FILL });
  const burstAt = now - 200 * MIN;                                                     // 300 extra posts, one every 20 ms
  for (let j = 0; j < 300; j++) entries.push({ k: 1000 + j, createdAt: burstAt + j * 20, indexedAt: burstAt + j * 20, text: FILL });
  const db = makeDB(); await seed(db, { keywords: [PH] });
  const { errors } = await runUntilDrained(db, timedCorpus(entries, "sortAt"), 60);
  assert.ok(errors.some((e) => /more results than can be read within 10s/.test(e)), "the skipped slice is reported");
  const expectedOutside = entries.filter((e) => e.text === LEAD_TEXT).map((e) => URI(e.k));
  const saved = new Set(await savedUris(db));
  for (const u of expectedOutside) assert.ok(saved.has(u), "leads outside the burst are all found");
});
