// B3 (older results beyond two full pages) and B7 (rotation after an early stop).
import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./helpers/d1.js";
import { runScan, deps, chooseSplit, splitAt } from "../src/scan.js";
import { installFetch, res, mkPost, LEAD_TEXT, corpus, validJwt, seed, setting, countPosts, ENV } from "./helpers/bsky.js";

const origSleep = deps.sleep;
test.beforeEach(() => { deps.sleep = async () => {}; });
test.afterEach(() => { deps.sleep = origSleep; });

const PH = "need an illustrator";
const FILL = "Artists are so talented";
async function scan(db, handlers) {
  const f = installFetch(handlers);
  try { const r = await runScan(Object.assign({ DB: db }, ENV)); return { r, f }; } finally { f.restore(); }
}
const backfill = async (db) => JSON.parse((await setting(db, "phrase_backfill")) || "{}");
const clock = async (db, ph) => JSON.parse((await setting(db, "phrase_last_run")) || "{}")[ph || PH];
const savedUris = async (db) => new Set((await db.prepare("SELECT uri FROM posts").all()).results.map((x) => x.uri));
// 250 posts, newest first; real leads at chosen positions (some beyond the 200 two pages can read)
function specs(n, leadAt) { return Array.from({ length: n }, (_, i) => leadAt.includes(i) ? LEAD_TEXT : FILL); }

// ---------------- B3 ----------------
// Pending older results are kept as TIME WINDOWS per phrase ({ phrase: [[fromISO, toISO], ...] }) and only ever cut in time.
const wins = async (db) => (await backfill(db))[PH] || [];
async function drainScans(db, c, max) {
  let last, scans = 0;
  for (let i = 0; i < (max || 12); i++) {
    last = await scan(db, { search: (call) => c.search(call) }); scans++;
    if (JSON.stringify(await backfill(db)) === "{}") break;
  }
  return { last, scans };
}
test("[B3] posts beyond two full pages are queued as older windows and picked up by the next scans", async () => {
  const db = makeDb(); await seed(db, { keywords: [PH] });
  const c = corpus(specs(250, [3, 150, 230, 249]));
  const s1 = await scan(db, { search: (call) => c.search(call) });
  assert.equal(s1.r.newlySaved, 2);                       // the two inside the newest 200
  assert.equal(s1.f.searches().length, 2);
  assert.ok(s1.r.olderWindowsQueued >= 1); assert.equal(s1.r.olderWindowsPending, s1.r.olderWindowsQueued);
  assert.ok(await clock(db), "the newest part is covered, so the clock may advance");
  assert.ok((await wins(db)).length >= 1);
  const { scans } = await drainScans(db, c, 10);
  assert.equal(await countPosts(db), 4);
  assert.deepEqual(await backfill(db), {});
  assert.ok(scans <= 8);
});
test("[B3] pending windows are read with since/until inside the last 7 days; the normal search comes first and has no until", async () => {
  const db = makeDb(); await seed(db, { keywords: [PH] });
  const c = corpus(specs(250, []));
  await scan(db, { search: (call) => c.search(call) });
  const s2 = await scan(db, { search: (call) => c.search(call) });
  const calls = s2.f.searches();
  assert.equal(calls[0].params.until, undefined);
  const back = calls.filter((x) => x.params.until);
  assert.ok(back.length >= 1);
  for (const b of back) { assert.ok(Date.parse(b.params.since) >= Date.now() - 7 * 86400000 - 5000); assert.ok(Date.parse(b.params.until) > Date.parse(b.params.since)); }
});
test("[B3] a very deep backlog is worked off over several scans without losing anything, with bounded requests per scan", async () => {
  const db = makeDb(); await seed(db, { keywords: [PH] });
  const lead = [10, 190, 210, 390, 410, 590, 610, 745];
  const c = corpus(specs(750, lead));
  let most = 0;
  for (let i = 0; i < 20; i++) { const x = await scan(db, { search: (call) => c.search(call) }); most = Math.max(most, x.f.searches().length); if (JSON.stringify(await backfill(db)) === "{}") break; }
  assert.equal(await countPosts(db), lead.length);
  assert.deepEqual(await backfill(db), {});
  assert.ok(most <= 4, "1 phrase x 2 pages + at most 2 backfill pages, saw " + most);
});
test("[B3] at most 2 backfill pages are read per scan, however many windows are pending", async () => {
  const db = makeDb(); const kws = Array.from({ length: 4 }, (_, i) => "phrase " + i + " x");
  await seed(db, { keywords: kws });
  const c = corpus(specs(250, []));
  await scan(db, { search: (call) => c.search(call) });
  const queued = Object.values(await backfill(db)).reduce((n, l) => n + l.length, 0);
  assert.ok(queued >= 4);
  const s2 = await scan(db, { search: (call) => c.search(call) });
  assert.ok(s2.f.searches().filter((x) => x.params.until).length <= 2);
});
test("[B3] if the pending list is full, the clock does not advance (no silent skip)", async () => {
  const db = makeDb(); const kws = Array.from({ length: 108 }, (_, i) => "phrase number " + i);
  const t = Date.now(), seeded = {};
  for (let i = 8; i < 108; i++) seeded[kws[i]] = Array.from({ length: 5 }, (_, k) => [new Date(t - 7200000 - k * 600000).toISOString(), new Date(t - 6900000 - k * 600000).toISOString()]);
  await seed(db, { keywords: kws, phrase_backfill: seeded });                      // 100 phrases x 5 = 500 windows = the cap
  const c = corpus(specs(250, []));
  const x = await scan(db, { search: (call) => call.params.until ? res(500, {}) : c.search(call) });
  assert.equal(await clock(db, kws[0]), undefined);
  assert.match(x.r.errors.join(";"), /pending list is full; will retry the same window/);
});
test("[B3] an older pending window stays when the same phrase truncates again; the new gap is added next to it", async () => {
  const db = makeDb(); const t = Date.now();
  const old = [new Date(t - 3 * 3600000).toISOString(), new Date(t - 2 * 3600000).toISOString()];
  await seed(db, { keywords: [PH], phrase_backfill: { [PH]: [old] } });
  const c = corpus(specs(250, []));
  await scan(db, { search: (call) => call.params.until ? res(500, {}) : c.search(call) });   // old window cannot be read this time
  const w = await wins(db);
  assert.ok(w.some((x) => x[0] === old[0] && x[1] === old[1]), "old window untouched");
  assert.ok(w.length >= 2, "new gap added");
});
test("[B3] a window that is still too full when only seconds wide is skipped with a visible error, never silently", async () => {
  const db = makeDb(); const t = Date.now();
  const w = [new Date(t - 8000).toISOString(), new Date(t).toISOString()];             // 8 s wide: below the 10 s minimum split
  await seed(db, { keywords: [PH], phrase_backfill: { [PH]: [w] } });
  const full = Array.from({ length: 100 }, (_, i) => mkPost(i + 1, FILL));
  const x = await scan(db, { search: (call) => call.params.until ? res(200, { posts: full, cursor: "more" }) : res(200, { posts: [] }) });
  assert.match(x.r.errors.join(";"), /more results than can be read within 10s/);
  assert.deepEqual(await backfill(db), {});
});
test("[B3] a server that ignores since/until still cannot make the pending list grow without bound or loop forever", async () => {
  const db = makeDb(); const t = Date.now();
  await seed(db, { keywords: [PH], phrase_backfill: { [PH]: [[new Date(t - 40000).toISOString(), new Date(t).toISOString()]] } });
  const full = Array.from({ length: 100 }, (_, i) => mkPost(i + 1, FILL));
  let sizes = [];
  for (let i = 0; i < 20; i++) {
    await scan(db, { search: (call) => call.params.until ? res(200, { posts: full, cursor: "more" }) : res(200, { posts: [] }) });
    sizes.push((await wins(db)).length);
    if (!sizes[sizes.length - 1]) break;
  }
  assert.equal(sizes[sizes.length - 1], 0, "ends, sizes: " + sizes.join(","));
  assert.ok(Math.max(...sizes) <= 500);
});
test("[B3] a failed backfill read leaves the pending window exactly as it was", async () => {
  const db = makeDb(); const t = Date.now();
  const w = [new Date(t - 3600000).toISOString(), new Date(t - 1800000).toISOString()];
  await seed(db, { keywords: [PH], phrase_backfill: { [PH]: [w] } });
  await scan(db, { search: (call) => call.params.until ? res(400, { error: "BadQueryString" }) : res(200, { posts: [] }) });
  assert.deepEqual(await wins(db), [w]);
});
test("[B3] posts found by an old window beyond the save cap keep the window pending until they are all saved", async () => {
  const db = makeDb(); const t = Date.now();
  const w = [new Date(t - 3600000).toISOString(), new Date(t - 60000).toISOString()];
  await seed(db, { keywords: [PH], phrase_backfill: { [PH]: [w] } });
  const posts = Array.from({ length: 50 }, (_, i) => mkPost(i + 1, LEAD_TEXT, { createdAt: new Date(t - 120000 - i * 1000).toISOString() }));
  const h = (call) => call.params.until ? res(200, { posts }) : res(200, { posts: [] });
  const x = await scan(db, { search: h });
  assert.equal(x.r.leftForNextScan, 20); assert.deepEqual(await wins(db), [w]);
  await scan(db, { search: h });
  assert.equal(await countPosts(db), 50); assert.deepEqual(await backfill(db), {});
});
test("[B3] pending windows for removed keywords or older than 7 days are dropped", async () => {
  const db = makeDb(); const t = Date.now();
  await seed(db, { keywords: [PH], phrase_backfill: {
    "gone keyword": [[new Date(t - 3600000).toISOString(), new Date(t - 1800000).toISOString()]],
    [PH]: [[new Date(t - 9 * 86400000).toISOString(), new Date(t - 8 * 86400000).toISOString()]] } });
  const x = await scan(db, { search: () => res(200, { posts: [] }) });
  assert.deepEqual(await backfill(db), {}); assert.equal(x.f.searches().filter((c) => c.params.until).length, 0);
});
test("[B3] a rate limit stops the scan before any window is read and leaves every window alone", async () => {
  const db = makeDb(); const t = Date.now();
  const w = [new Date(t - 3600000).toISOString(), new Date(t - 1800000).toISOString()];
  await seed(db, { keywords: [PH], phrase_backfill: { [PH]: [w] } });
  const x = await scan(db, { search: () => res(429, {}, { "retry-after": "120" }) });
  assert.equal(x.f.searches().length, 1); assert.deepEqual(await wins(db), [w]);
});
test("[B3] no window is recorded when results end before the second page fills", async () => {
  const db = makeDb(); await seed(db, { keywords: [PH] });
  const c = corpus(specs(150, []));
  const x = await scan(db, { search: (call) => c.search(call) });
  assert.equal(x.r.olderWindowsQueued, 0); assert.equal(await setting(db, "phrase_backfill"), null);
});
test("[B3] the clock does not advance and no window is queued while the scan is incomplete (save cap); it all happens once complete", async () => {
  const db = makeDb(); await seed(db, { keywords: [PH] });
  const c = corpus(specs(250, Array.from({ length: 60 }, (_, i) => i)));          // 60 leads in the newest 200: more than the 30 save cap
  const s1 = await scan(db, { search: (call) => c.search(call) });
  assert.equal(s1.r.newlySaved, 30); assert.equal(await clock(db), undefined); assert.equal(await setting(db, "phrase_backfill"), null);
  await scan(db, { search: (call) => c.search(call) });
  assert.ok(await clock(db)); assert.ok((await wins(db)).length >= 1);
});

// ---------------- B7 ----------------
const kws12 = Array.from({ length: 12 }, (_, i) => "phrase number " + i);
const offset = async (db) => await setting(db, "rotate_offset");
test("[B7] a scan that stops at the first phrase (rate limit) does not advance the rotation", async () => {
  const db = makeDb(); await seed(db, { keywords: kws12 });
  const x = await scan(db, { search: () => res(429, {}, { "retry-after": "120" }) });
  assert.equal(x.r.status, "error");                       // nothing was searched, so nothing is written
  assert.equal((await offset(db)) ?? "0", "0");
});
test("[B7] a scan that stops after 2 finished phrases advances the rotation by 2, and the next scan starts at the phrase it never reached", async () => {
  const db = makeDb(); await seed(db, { keywords: kws12 });
  await scan(db, { search: (c, i) => i < 2 ? res(200, { posts: [] }) : res(429, {}, { "retry-after": "120" }) });
  assert.equal(await offset(db), "2");
  await seed(db, { search_backoff_until: "0" });
  const x = await scan(db, { search: () => res(200, { posts: [] }) });
  assert.equal(x.f.searches()[0].params.q, '"phrase number 2"');
});
test("[B7] an auth failure behaves the same way", async () => {
  const db = makeDb(); await seed(db, { keywords: kws12, bsky_jwt: validJwt() });
  await scan(db, { search: (c, i) => i < 3 ? res(200, { posts: [] }) : res(401, {}) });
  assert.equal(await offset(db), "3");
});
test("[B7] a bad keyword is a normal finished phrase: the rotation still advances by the full 8", async () => {
  const db = makeDb(); await seed(db, { keywords: kws12 });
  await scan(db, { search: (c, i) => i === 1 ? res(400, { error: "BadQueryString" }) : res(200, { posts: [] }) });
  assert.equal(await offset(db), "8");
});
test("[B7] a normal full scan advances by 8 as before, including for lists shorter than 8", async () => {
  let db = makeDb(); await seed(db, { keywords: kws12 });
  await scan(db, { search: () => res(200, { posts: [] }) });
  assert.equal(await offset(db), "8");
  db = makeDb(); await seed(db, { keywords: ["alpha one", "beta two", "gamma three"] });
  await scan(db, { search: () => res(200, { posts: [] }) });
  assert.equal(await offset(db), "2");   // (0 + 8) % 3, exactly as before the fix
});
test("[B7] unsearched phrases never lose their clock, so even before this fix they were delayed, not skipped", async () => {
  const db = makeDb(); await seed(db, { keywords: kws12 });
  await scan(db, { search: (c, i) => i < 2 ? res(200, { posts: [] }) : res(429, {}, { "retry-after": "120" }) });
  const st = JSON.parse(await setting(db, "phrase_last_run"));
  assert.ok(st["phrase number 0"] && st["phrase number 1"]); assert.equal(st["phrase number 2"], undefined);
});

// ---------------- B7: failures that do NOT stop the scan ----------------
// Design decision (see docs/STEP1.md): a phrase that fails for its own reasons (bad query, HTTP 5xx, network, timeout,
// unreadable response) still counts as "done" for rotation purposes. Its clock is untouched, so its next turn re-covers the
// whole gap and nothing is lost; it is only delayed by one rotation. Not advancing would let one permanently failing phrase
// pin the rotation and starve every phrase behind it.
const FAILURES = {
  "HTTP 500": () => res(500, {}),
  "HTTP 520": () => res(520, {}),
  "network error": () => { throw new Error("socket closed"); },
  "timeout": (call) => new Promise((_, rej) => call.signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))),
  "unreadable response": () => res(200),
  "bad query (400)": () => res(400, { error: "BadQueryString" })
};
for (const [label, fail] of Object.entries(FAILURES)) {
  test("[B7] " + label + " on one phrase: rotation moves on, that phrase's clock is untouched, and its next turn covers the whole gap", async () => {
    const savedTimeout = deps.timeoutMs; if (label === "timeout") deps.timeoutMs = 25;
    try {
      const db = makeDb(); const t = Date.now();
      const oldClock = new Date(t - 2 * 3600000).toISOString();
      const target = "phrase number 1", post = mkPost(1, LEAD_TEXT, { createdAt: new Date(t - 3600000).toISOString() });
      const clocks = {}; kws12.forEach((k, i) => { if (i !== 1) clocks[k] = new Date(t - 3600000).toISOString(); }); clocks[target] = oldClock;
      await seed(db, { keywords: kws12, phrase_last_run: clocks });
      let failing = true;
      const handler = (call) => call.params.q === '"' + target + '"' ? (failing ? fail(call) : res(200, { posts: [post] })) : res(200, { posts: [] });

      const s1 = await scan(db, { search: handler });
      assert.equal(s1.r.status, "ok");
      assert.equal(await offset(db), "8");                                           // rotation did move past the failed phrase
      const st = JSON.parse(await setting(db, "phrase_last_run"));
      assert.equal(st[target], oldClock, "failed phrase keeps its OLD clock");
      assert.notEqual(st["phrase number 0"], clocks["phrase number 0"], "healthy phrases still advance");
      assert.match(s1.r.errors.join(";"), /phrase number 1:/);                       // the failure is visible, not silent
      assert.equal(await countPosts(db), 0);

      failing = false;                                                               // next rotation reaches phrase 1 again (offset 8 -> 8..11, 0..3)
      const s2 = await scan(db, { search: handler });
      const call = s2.f.searches().find((c) => c.params.q === '"' + target + '"');
      assert.ok(call, "phrase 1 is searched in the next rotation");
      assert.ok(Math.abs(Date.parse(call.params.since) - (Date.parse(oldClock) - 15 * 60000)) < 2000, "its window starts at the old clock, not at the failure time");
      assert.equal(s2.r.newlySaved, 1);                                              // the post made during the outage is found
      const st2 = JSON.parse(await setting(db, "phrase_last_run"));
      assert.notEqual(st2[target], oldClock);                                        // and now the clock advances
    } finally { deps.timeoutMs = savedTimeout; }
  });
}
test("[B7] if every phrase fails, nothing is written: rotation and clocks stay exactly as they were", async () => {
  const db = makeDb(); await seed(db, { keywords: kws12, rotate_offset: "4" });
  const x = await scan(db, { search: () => res(500, {}) });
  assert.equal(x.r.status, "error"); assert.equal(await offset(db), "4"); assert.equal(await setting(db, "phrase_last_run"), null);
});

// ---------------- window arithmetic (pure) ----------------
test("[B3] chooseSplit/splitAt: parts cover the whole window, overlap at the seam, shrink by >= 15%, and always terminate", () => {
  const rnd = (() => { let s = 4242; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();
  for (let n = 0; n < 500; n++) {
    const a = 1.7e12 + Math.floor(rnd() * 1e9), width = 10000 + Math.floor(rnd() * 6e8), b = a + width;
    const hint = rnd() < 0.3 ? NaN : a + Math.floor(rnd() * width * 1.4 - width * 0.2);   // hints may be junk or outside the window
    let work = [[a, b]], steps = 0, covered = [];
    while (work.length) {
      const [wa, wb] = work.pop();
      const cut = chooseSplit(wa, wb, hint);
      if (cut === null) { covered.push([wa, wb]); continue; }
      assert.ok(cut > wa && cut < wb);
      const [l, r] = splitAt(wa, wb, cut);
      assert.equal(l[0], wa); assert.equal(r[1], wb); assert.ok(l[1] > r[0], "overlap at the seam");
      assert.ok(l[1] - l[0] <= (wb - wa) * 0.85 + 1 && r[1] - r[0] <= (wb - wa) * 0.85 + 1, "each part is at least 15% narrower");
      work.push(l, r); steps++;
      assert.ok(steps < 200000, "terminates");
    }
    covered.sort((x, y) => x[0] - y[0]);                                                   // union of the leaves is exactly [a, b)
    assert.equal(covered[0][0], a); assert.equal(covered[covered.length - 1][1], b);
    for (let i = 1; i < covered.length; i++) assert.ok(covered[i][0] <= covered[i - 1][1], "no gap between leaves");
  }
});
test("[B3] chooseSplit refuses windows narrower than 10 s and ignores hints outside the middle half", () => {
  assert.equal(chooseSplit(0, 9999, 5000), null);
  assert.equal(chooseSplit(0, 100000, 1000), 50000);       // hint near the edge -> plain middle
  assert.equal(chooseSplit(0, 100000, 40000), 40000);      // hint in the middle half is used
});


test("[B3] uncovered(): a new window queues only what is not pending yet, never losing coverage", async () => {
  const { uncovered } = await import("../src/scan.js");
  const rnd = (() => { let s = 99; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();
  for (let n = 0; n < 400; n++) {
    const a = 1e12 + Math.floor(rnd() * 1e8), b = a + 20000 + Math.floor(rnd() * 1e8);
    const covers = Array.from({ length: Math.floor(rnd() * 5) }, () => { const ca = a - 5e6 + Math.floor(rnd() * 1.1e8), cb = ca + 3000 + Math.floor(rnd() * 5e7); return { phrase: "p", a: ca, b: cb }; });
    const pieces = uncovered(a, b, covers);
    // every probe point of [a, b) is covered by an existing window OR by a returned piece
    for (let k = 0; k < 60; k++) {
      const x = a + Math.floor(rnd() * (b - a));
      const inCover = covers.some((c) => x >= c.a && x < c.b), inPiece = pieces.some(([pa, pb]) => x >= pa && x < pb);
      // slivers narrower than 2 s next to an existing window are intentionally dropped; the existing window's seam overlap covers them
      const nearCover = covers.some((c) => Math.abs(x - c.a) < 2500 || Math.abs(x - c.b) < 2500);
      assert.ok(inCover || inPiece || nearCover, "point " + (x - a) + " lost");
    }
    for (const [pa, pb] of pieces) assert.ok(pa >= a && pb <= b && pb > pa);
  }
});
test("[B3] uncovered(): sub-2-second gaps between independent windows are still queued", async () => {
  const { uncovered } = await import("../src/scan.js");
  const pieces = uncovered(0, 10000, [
    { phrase: "p", a: 0, b: 4000 },
    { phrase: "p", a: 5000, b: 10000 }
  ]);
  // Existing windows do not automatically cover the 1-second gap between them.
  assert.ok(pieces.some(([a, b]) => a <= 4000 && b >= 5000), JSON.stringify(pieces));
});

test("[B3] tidyWindows(): near-duplicate windows merge into a union that covers both; seam overlaps of 1 s are left alone", async () => {
  const { tidyWindows, splitAt } = await import("../src/scan.js");
  const merged = tidyWindows([{ phrase: "p", a: 0, b: 100000 }, { phrase: "p", a: 5000, b: 120000 }, { phrase: "q", a: 0, b: 100000 }]);
  assert.deepEqual(merged.filter((w) => w.phrase === "p"), [{ phrase: "p", a: 0, b: 120000 }]);
  assert.equal(merged.filter((w) => w.phrase === "q").length, 1);
  const [l, r] = splitAt(0, 100000, 50000);
  assert.equal(tidyWindows([{ phrase: "p", a: l[0], b: l[1] }, { phrase: "p", a: r[0], b: r[1] }]).length, 2);
});

test("[B3] overlapping windows already in the settings (for example from an older run) are tidied into their union on the next scan", async () => {
  const db = makeDb(); const t = Date.now();
  const A = [new Date(t - 3 * 3600000).toISOString(), new Date(t - 2 * 3600000).toISOString()];
  const B = [new Date(t - 2.5 * 3600000).toISOString(), new Date(t - 1 * 3600000).toISOString()];
  await seed(db, { keywords: [PH], phrase_backfill: { [PH]: [A, B] } });
  await scan(db, { search: (call) => call.params.until ? res(500, {}) : res(200, { posts: [] }) });   // windows cannot be read this scan
  assert.deepEqual(await wins(db), [[A[0], B[1]]], "one window covering both");
});
test("[B3] the pending list is hard-capped at 500 windows: a split that would exceed it skips that window with a visible error", async () => {
  const db = makeDb(); const t = Date.now(), kws = Array.from({ length: 100 }, (_, i) => "phrase number " + i);
  const seeded = {}, newestUntil = new Date(t - 60000).toISOString();
  kws.forEach((k, i) => { seeded[k] = Array.from({ length: 5 }, (_, j) => i === 0 && j === 0
    ? [new Date(t - 3600000).toISOString(), newestUntil]
    : [new Date(t - 7200000 - (i * 5 + j) * 900000).toISOString(), new Date(t - 7200000 - (i * 5 + j) * 900000 + 600000).toISOString()]); });
  await seed(db, { keywords: kws, phrase_backfill: seeded });                                          // exactly 500 windows
  const full = Array.from({ length: 100 }, (_, i) => mkPost(i + 1, FILL));
  const x = await scan(db, { search: (call) => !call.params.until ? res(200, { posts: [] }) : call.params.until === newestUntil ? res(200, { posts: full, cursor: "more" }) : res(500, {}) });
  const total = Object.values(await backfill(db)).reduce((n, l) => n + l.length, 0);
  assert.ok(total <= 500, "list size " + total);
  assert.match(x.r.errors.join(";"), /pending list is full; the window starting/);
});

test("[B3] reading an old window never hides that every normal search failed (the scan is still reported as an error)", async () => {
  const db = makeDb(); const t = Date.now();
  await seed(db, { keywords: [PH], phrase_backfill: { [PH]: [[new Date(t - 3600000).toISOString(), new Date(t - 1800000).toISOString()]] } });
  const x = await scan(db, { search: (call) => call.params.until ? res(200, { posts: [] }) : res(500, {}) });
  assert.equal(x.r.status, "error"); assert.match(x.r.error, /All searches failed/);
});
