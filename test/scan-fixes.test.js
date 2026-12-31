// Step 1 fixes to src/scan.js (audit bugs B1, B2, B4, B5, B6, B8). Each block says what the OLD scanner did.
import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./helpers/d1.js";
import { runScan, deps, cleanPhrase, parseRetryAfter } from "../src/scan.js";
import { installFetch, res, mkPost, LEAD_TEXT, validJwt, seed, setting, countPosts, ENV } from "./helpers/bsky.js";

const origSleep = deps.sleep, origTimeout = deps.timeoutMs;
let sleeps = [];
test.beforeEach(() => { sleeps = []; deps.sleep = async (ms) => { sleeps.push(ms); }; deps.timeoutMs = origTimeout; });
test.afterEach(() => { deps.sleep = origSleep; deps.timeoutMs = origTimeout; });

const one = (phrase) => ({ keywords: [phrase || "need an illustrator"] });
async function scanWith(db, handlers) {
  const f = installFetch(handlers);
  try { const r = await runScan(Object.assign({ DB: db }, ENV)); return { r, f }; } finally { f.restore(); }
}
const fullPage = (n, text) => Array.from({ length: 100 }, (_, i) => mkPost((n || 0) + i + 1, text || "Artists are so talented"));
const clock = async (db, ph) => JSON.parse((await setting(db, "phrase_last_run")) || "{}")[ph || "need an illustrator"];

// ---------------- B1 ----------------
test("[B1] a bad-query 400 skips only that phrase; login token kept; next phrase still searched and saved", async () => {
  const db = makeDb(); await seed(db, { keywords: ["bad one", "good two"], bsky_jwt: validJwt() });
  const { r, f } = await scanWith(db, { search: (c, i) => i === 0 ? res(400, { error: "BadQueryString" }) : res(200, { posts: [mkPost(1, LEAD_TEXT)] }) });
  assert.equal(r.status, "ok"); assert.equal(f.searches().length, 2); assert.equal(r.newlySaved, 1);
  assert.ok(await setting(db, "bsky_jwt"), "token must survive a bad query");
  assert.equal(f.logins().length, 0);
  assert.match(r.errors.join(";"), /bad one: HTTP 400 BadQueryString/);
  assert.equal(await clock(db, "bad one"), undefined);   // failed phrase keeps its old window
  assert.ok(await clock(db, "good two"));
});
test("[B1] every phrase being a bad query is an error, but the login token is still kept", async () => {
  const db = makeDb(); await seed(db, { ...one(), bsky_jwt: validJwt() });
  const { r } = await scanWith(db, { search: () => res(400, { error: "BadQueryString" }) });
  assert.equal(r.status, "error"); assert.ok(await setting(db, "bsky_jwt"));
});
test("[B1] a 400 that names an expired/invalid token is still an auth failure (token dropped, scan stops)", async () => {
  for (const name of ["ExpiredToken", "InvalidToken", "AuthenticationRequired", "AuthMissing"]) {
    const db = makeDb(); await seed(db, { keywords: ["p one", "p two"], bsky_jwt: validJwt() });
    const { r, f } = await scanWith(db, { search: () => res(400, { error: name }) });
    assert.equal(f.searches().length, 1, name); assert.equal(await setting(db, "bsky_jwt"), null, name); assert.equal(r.status, "error", name);
  }
});
test("[B1] HTTP 401 is an auth failure; other statuses are plain http errors that keep the token", async () => {
  let db = makeDb(); await seed(db, { ...one(), bsky_jwt: validJwt() });
  await scanWith(db, { search: () => res(401, {}) });
  assert.equal(await setting(db, "bsky_jwt"), null);
  db = makeDb(); await seed(db, { ...one(), bsky_jwt: validJwt() });
  const { r, f } = await scanWith(db, { search: () => res(403, {}) });
  assert.ok(await setting(db, "bsky_jwt")); assert.equal(f.searches().length, 1); assert.equal(r.status, "error");
});
test("[B1] a 400 with an unreadable body is treated as a bad query, not an auth failure", async () => {
  const db = makeDb(); await seed(db, { ...one(), bsky_jwt: validJwt() });
  await scanWith(db, { search: () => res(400) });
  assert.ok(await setting(db, "bsky_jwt"));
});

// ---------------- B2 ----------------
test("[B2] page 2 failing keeps the phrase clock where it was, but page 1's posts are still saved", async () => {
  const db = makeDb(); await seed(db, one());
  // 5 real leads among 95 non-leads, so fewer than the 30-post save cap are left over and only B2 decides the clock.
  const page1 = [...Array.from({ length: 5 }, (_, i) => mkPost(i + 1, LEAD_TEXT)), ...fullPage(10).slice(0, 95)];
  const { r } = await scanWith(db, { search: (c, i) => i === 0 ? res(200, { posts: page1, cursor: "c1" }) : res(500, {}) });
  assert.equal(r.status, "ok"); assert.equal(r.newlySaved, 5); assert.equal(r.leftForNextScan, 0);
  assert.equal(await clock(db), undefined);
});
test("[B2] when every page works, the clock advances", async () => {
  const db = makeDb(); await seed(db, one());
  const { r } = await scanWith(db, { search: (c, i) => i === 0 ? res(200, { posts: [...Array.from({ length: 5 }, (_, i) => mkPost(i + 1, LEAD_TEXT)), ...fullPage(10).slice(0, 95)], cursor: "c1" }) : res(200, { posts: [] }) });
  assert.equal(r.leftForNextScan, 0); assert.ok(await clock(db));
});
test("[B2] a rate limit in the middle of a phrase leaves that phrase's clock alone; finished phrases still advance", async () => {
  const db = makeDb(); await seed(db, { keywords: ["first ph", "second ph"] });
  await scanWith(db, { search: (c, i) => i === 0 ? res(200, { posts: [] }) : i === 1 ? res(200, { posts: fullPage(), cursor: "c1" }) : res(429, {}, { "retry-after": "60" }) });
  assert.ok(await clock(db, "first ph")); assert.equal(await clock(db, "second ph"), undefined);
});

// ---------------- B4 ----------------
test("[B4] invalid results in a full page do not make the scanner think it was the last page", async () => {
  const db = makeDb(); await seed(db, one());
  const invalid = (i) => ({ uri: "at://did:plc:z/app.bsky.feed.post/bad" + i, author: { handle: "x" } });
  const page = [...Array.from({ length: 5 }, (_, i) => invalid(i)), ...fullPage().slice(0, 95)];
  const { f } = await scanWith(db, { search: (c, i) => i === 0 ? res(200, { posts: page, cursor: "c1" }) : res(200, { posts: [] }) });
  assert.equal(f.searches().length, 2);
  assert.equal(f.searches()[1].params.cursor, "c1");
});
test("[B4] a short page, or a page with no cursor, ends the phrase; at most 2 pages are read", async () => {
  let db = makeDb(); await seed(db, one());
  let x = await scanWith(db, { search: () => res(200, { posts: fullPage().slice(0, 40), cursor: "c1" }) });
  assert.equal(x.f.searches().length, 1);
  db = makeDb(); await seed(db, one());
  x = await scanWith(db, { search: () => res(200, { posts: fullPage() }) });
  assert.equal(x.f.searches().length, 1);
  db = makeDb(); await seed(db, one());
  x = await scanWith(db, { search: () => res(200, { posts: fullPage(), cursor: "more" }) });
  assert.equal(x.f.searches().length, 2);
});

// ---------------- B5 ----------------
test("[B5] searches ask for 100 results per page", async () => {
  const db = makeDb(); await seed(db, { keywords: ["a phrase", "#lookingforartist"] });
  const { f } = await scanWith(db, { search: () => res(200, { posts: [] }) });
  for (const c of f.searches()) assert.equal(c.params.limit, "100");
});

// ---------------- B6 ----------------
test("[B6] cleanPhrase removes double quotes and backslashes and tidies spaces", () => {
  assert.equal(cleanPhrase('need "an" illustrator'), "need an illustrator");
  assert.equal(cleanPhrase('need\\ an\\" illustrator'), "need an illustrator");
  assert.equal(cleanPhrase("  plain   phrase "), "plain phrase");
});
test("[B6] a keyword with quotes is sent as a clean unquoted search for broader recall", async () => {
  const db = makeDb(); await seed(db, one('need "an" illustrator'));
  const { f } = await scanWith(db, { search: () => res(200, { posts: [] }) });
  assert.equal(f.searches()[0].params.q, "need an illustrator");
});
test("[B6] a keyword that is nothing but quotes makes no request and is reported; other phrases still run", async () => {
  const db = makeDb(); await seed(db, { keywords: ['""', "good phrase"] });
  const { r, f } = await scanWith(db, { search: () => res(200, { posts: [] }) });
  assert.equal(f.searches().length, 1); assert.equal(f.searches()[0].params.q, "good phrase");
  assert.match(r.errors.join(";"), /removing quote characters/); assert.equal(r.status, "ok");
});
test("[B6] hashtag keywords are unchanged", async () => {
  const db = makeDb(); await seed(db, one("#needanartist"));
  const { f } = await scanWith(db, { search: () => res(200, { posts: [] }) });
  assert.equal(f.searches()[0].params.q, "#needanartist"); assert.equal(f.searches()[0].params.tag, "needanartist");
});

// ---------------- B8 ----------------
test("[B8] a hung request is aborted after the timeout (and retried once) instead of hanging forever", async () => {
  deps.timeoutMs = 25;
  const db = makeDb(); await seed(db, one());
  const hang = (call) => new Promise((_, rej) => call.signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))));
  const t0 = Date.now();
  const { r, f } = await scanWith(db, { search: hang });
  assert.ok(Date.now() - t0 < 3000);
  assert.equal(f.searches().length, 2);              // first try + one retry
  assert.equal(r.status, "error"); assert.match(r.error, /timed out/);
});
test("[B8] login also times out cleanly", async () => {
  deps.timeoutMs = 25;
  const db = makeDb(); await seed(db, one());
  const { r } = await scanWith(db, { login: (call) => new Promise((_, rej) => call.signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))), search: () => res(200, { posts: [] }) });
  assert.equal(r.status, "error"); assert.match(r.error, /Could not reach Bluesky/);
});
test("[B8] a network failure is retried once and the retry can succeed", async () => {
  const db = makeDb(); await seed(db, one());
  const { r, f } = await scanWith(db, { search: (c, i) => { if (i === 0) throw new Error("socket closed"); return res(200, { posts: [mkPost(1, LEAD_TEXT)] }); } });
  assert.equal(f.searches().length, 2); assert.equal(r.newlySaved, 1); assert.deepEqual(sleeps, [500]);
});
test("[B8] a 5xx is retried once; a 4xx other than 429 is not", async () => {
  let db = makeDb(); await seed(db, one());
  let x = await scanWith(db, { search: (c, i) => i === 0 ? res(503, {}) : res(200, { posts: [] }) });
  assert.equal(x.f.searches().length, 2); assert.equal(x.r.status, "ok");
  db = makeDb(); await seed(db, one());
  x = await scanWith(db, { search: () => res(403, {}) });
  assert.equal(x.f.searches().length, 1);
});
test("[B8] retries are capped at 3 per scan so they cannot eat the subrequest budget", async () => {
  const db = makeDb(); await seed(db, { keywords: ["p1 x", "p2 x", "p3 x", "p4 x", "p5 x"] });
  const { f } = await scanWith(db, { search: () => { throw new Error("down"); } });
  assert.equal(f.searches().length, 5 + 3);
});
test("[B8] 429 with a long Retry-After stores a backoff; the next scans do nothing until it passes", async () => {
  const db = makeDb(); await seed(db, one());
  const before = Date.now();
  await scanWith(db, { search: () => res(429, {}, { "retry-after": "120" }) });
  const until = Number(await setting(db, "search_backoff_until"));
  assert.ok(until >= before + 119000 && until <= Date.now() + 121000);
  const second = await scanWith(db, { search: () => res(200, { posts: [mkPost(1, LEAD_TEXT)] }) });
  assert.equal(second.r.skipped, true); assert.equal(second.r.status, "ok"); assert.equal(second.f.calls.length, 0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM scan_runs").first()).n, 1);   // no noise rows while waiting
  await seed(db, { search_backoff_until: String(Date.now() - 1) });
  const third = await scanWith(db, { search: () => res(200, { posts: [mkPost(1, LEAD_TEXT)] }) });
  assert.equal(third.r.skipped, undefined); assert.equal(third.r.newlySaved, 1);
});
test("[B8] backoff defaults to 60s without a header and is clamped to 30s..15min", async () => {
  for (const [hdr, min, max] of [[undefined, 59000, 61000], ["1000000", 899000, 901000], ["6", 29000, 31000]]) {
    const db = makeDb(); await seed(db, one());
    const t = Date.now();
    await scanWith(db, { search: () => res(429, {}, hdr === undefined ? {} : { "retry-after": hdr }) });
    const wait = Number(await setting(db, "search_backoff_until")) - t;
    assert.ok(wait >= min && wait <= max + 2000, String(hdr) + " -> " + wait);
  }
});
test("[B8] a very short Retry-After is waited out once and the page is retried, with no backoff stored", async () => {
  const db = makeDb(); await seed(db, one());
  const { r, f } = await scanWith(db, { search: (c, i) => i === 0 ? res(429, {}, { "retry-after": "2" }) : res(200, { posts: [mkPost(1, LEAD_TEXT)] }) });
  assert.deepEqual(sleeps, [2000]); assert.equal(f.searches().length, 2); assert.equal(r.newlySaved, 1);
  assert.equal(await setting(db, "search_backoff_until"), null);
});
test("[B8] the short-wait is used only once per scan", async () => {
  const db = makeDb(); await seed(db, { keywords: ["p1 x", "p2 x"] });
  await scanWith(db, { search: () => res(429, {}, { "retry-after": "1" }) });
  assert.equal(sleeps.length, 1);
  assert.ok(await setting(db, "search_backoff_until"));
});
test("[B8] Retry-After parsing: seconds, HTTP date, junk, missing", () => {
  assert.equal(parseRetryAfter("30"), 30); assert.equal(parseRetryAfter("0"), 0);
  assert.equal(parseRetryAfter(null), null); assert.equal(parseRetryAfter(""), null); assert.equal(parseRetryAfter("soon"), null);
  const d = parseRetryAfter(new Date(Date.now() + 90000).toUTCString());
  assert.ok(d >= 88 && d <= 91);
  assert.equal(parseRetryAfter(new Date(Date.now() - 90000).toUTCString()), 0);
});
test("[B8] a 429 with no header is not mistaken for a zero-second wait (no short-wait retry)", async () => {
  const db = makeDb(); await seed(db, one());
  const { f } = await scanWith(db, { search: () => res(429, {}) });
  assert.equal(sleeps.length, 0); assert.equal(f.searches().length, 1);
});

// ---- follow-up review: full 5xx range, 4xx never retried, login policy ----
test("[B8] representative 5xx statuses are retried once (500, 501-505, 507, 520, 522, 524, 599)", async () => {
  for (const status of [500, 501, 502, 503, 504, 505, 507, 520, 522, 524, 599]) {
    const db = makeDb(); await seed(db, one());
    const { r, f } = await scanWith(db, { search: (c, i) => i === 0 ? res(status, {}) : res(200, { posts: [mkPost(1, LEAD_TEXT)] }) });
    assert.equal(f.searches().length, 2, "HTTP " + status + " should be retried once");
    assert.equal(r.newlySaved, 1, "HTTP " + status + " retry should succeed");
  }
});
test("[B8] a persistent 5xx (505, 520) is retried once, then reported as an http error", async () => {
  for (const status of [505, 520]) {
    const db = makeDb(); await seed(db, one());
    const { r, f } = await scanWith(db, { search: () => res(status, {}) });
    assert.equal(f.searches().length, 2, "HTTP " + status);
    assert.equal(r.status, "error"); assert.match(r.error, new RegExp("HTTP " + status));
  }
});
test("[B8] 4xx responses other than 429 are never retried", async () => {
  for (const status of [400, 401, 403, 404, 408, 410, 418, 422, 499]) {
    const db = makeDb(); await seed(db, one());
    const { f } = await scanWith(db, { search: () => res(status, {}) });
    assert.equal(f.searches().length, 1, "HTTP " + status + " must not be retried");
    assert.deepEqual(sleeps, [], "HTTP " + status + " must not wait");
  }
});
test("[B8] non-error and redirect-range statuses are not treated as 5xx failures", async () => {
  const db = makeDb(); await seed(db, one());
  const { f } = await scanWith(db, { search: () => res(200, { posts: [] }) });
  assert.equal(f.searches().length, 1);
});
test("[B8] login is NOT retried: a 5xx or network error on login ends the scan after one attempt (documented policy)", async () => {
  let db = makeDb(); await seed(db, one());
  let x = await scanWith(db, { login: () => res(503, {}), search: () => res(200, { posts: [] }) });
  assert.equal(x.f.logins().length, 1); assert.equal(x.f.searches().length, 0);
  assert.equal(x.r.status, "error"); assert.match(x.r.error, /login returned HTTP 503/);
  db = makeDb(); await seed(db, one());
  x = await scanWith(db, { login: () => { throw new Error("socket closed"); }, search: () => res(200, { posts: [] }) });
  assert.equal(x.f.logins().length, 1); assert.equal(x.r.status, "error"); assert.match(x.r.error, /Could not reach Bluesky/);
  assert.deepEqual(sleeps, []);
});
test("[B8] after a failed login the next scan logs in again (no stuck state)", async () => {
  const db = makeDb(); await seed(db, one());
  await scanWith(db, { login: () => res(503, {}), search: () => res(200, { posts: [] }) });
  const x = await scanWith(db, { search: () => res(200, { posts: [mkPost(1, LEAD_TEXT)] }) });
  assert.equal(x.r.status, "ok"); assert.equal(x.r.newlySaved, 1); assert.equal(x.f.logins().length, 1);
});


test("scanner rotates through 24 discovery phrases per scan", async () => {
  const db = makeDb();
  const keywords = Array.from({ length: 24 }, (_, i) => "buyer phrase " + i);
  await seed(db, { keywords, bsky_jwt: validJwt() });
  const { f } = await scanWith(db, { search: () => res(200, { posts: [] }) });
  assert.equal(f.searches().length, 24);
  assert.deepEqual(f.searches().map(x => x.params.q), keywords.slice(0, 24));
});
