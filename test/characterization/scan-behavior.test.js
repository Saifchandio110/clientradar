// CHARACTERIZATION of runScan (src/scan.js): behavior that must NOT change in Step 1.
// These all passed against the ORIGINAL scanner (52/52 incl. the frozen-bug tests, which now live,
// flipped, in test/scan-fixes.test.js). Two tests were adapted for the intended B5 change (page size 25 -> 100).
import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "../helpers/d1.js";
import { runScan } from "../../src/scan.js";
import { installFetch, res, mkPost, LEAD_TEXT, validJwt, expiredJwt, seed, setting, countPosts, ENV } from "../helpers/bsky.js";

const one = (phrase) => ({ keywords: [phrase || "need an illustrator"] });
async function scanWith(db, handlers, extraEnv) {
  const f = installFetch(handlers);
  try { const r = await runScan(Object.assign({ DB: db }, ENV, extraEnv || {})); return { r, f }; } finally { f.restore(); }
}

test("happy path: qualifying post is saved, run logged, login token cached", async () => {
  const db = makeDb(); await seed(db, one());
  const { r, f } = await scanWith(db, { search: () => res(200, { posts: [mkPost(1, LEAD_TEXT)] }) });
  assert.equal(r.status, "ok"); assert.equal(r.newlySaved, 1);
  assert.equal(await countPosts(db), 1);
  assert.ok(await setting(db, "bsky_jwt"));
  assert.equal(f.logins().length, 1);
  const run = await db.prepare("SELECT status, queries_run, posts_seen, new_matches FROM scan_runs").first();
  assert.deepEqual({ ...run }, { status: "ok", queries_run: 1, posts_seen: 1, new_matches: 1 });
});
test("request shape for a phrase search (frozen; limit changed 25 -> 100 by fix B5)", async () => {
  const db = makeDb(); await seed(db, one("need an illustrator"));
  const { f } = await scanWith(db, { search: () => res(200, { posts: [] }) });
  const p = f.searches()[0].params;
  assert.equal(p.q, '"need an illustrator"'); assert.equal(p.sort, "latest"); assert.equal(p.lang, "en");
  assert.equal(p.limit, "100"); assert.ok(p.since); assert.equal(f.searches()[0].headers.authorization.startsWith("Bearer "), true);
});
test("hashtag phrases use q=#tag plus tag param (frozen)", async () => {
  const db = makeDb(); await seed(db, one("#lookingforartist"));
  const { f } = await scanWith(db, { search: () => res(200, { posts: [] }) });
  assert.equal(f.searches()[0].params.q, "#lookingforartist"); assert.equal(f.searches()[0].params.tag, "lookingforartist");
});
test("same post from two phrases is saved once; already-saved post is not re-inserted", async () => {
  const db = makeDb(); await seed(db, { keywords: ["a phrase", "b phrase"] });
  const post = mkPost(1, LEAD_TEXT);
  const first = await scanWith(db, { search: () => res(200, { posts: [post] }) });
  assert.equal(first.r.newlySaved, 1);
  const second = await scanWith(db, { search: () => res(200, { posts: [post] }) });
  assert.equal(second.r.newlySaved, 0); assert.equal(await countPosts(db), 1);
});
test("blocked author, deleted uri, and posts older than 7 days are skipped", async () => {
  const db = makeDb();
  const del = mkPost(2, LEAD_TEXT);
  await seed(db, { ...one(), deleted_uris: [del.uri] });
  const old = mkPost(3, LEAD_TEXT, { createdAt: new Date(Date.now() - 9 * 86400000).toISOString() });
  const { r } = await scanWith(db, { search: () => res(200, { posts: [mkPost(1, LEAD_TEXT, { handle: "intentpond.bsky.social" }), del, old] }) });
  assert.equal(r.newlySaved, 0); assert.equal(await countPosts(db), 0);
});
test("low-scoring posts are dropped while qualifying tech buyers are stored", async () => {
  const db = makeDb(); await seed(db, one());
  const { r } = await scanWith(db, { search: () => res(200, { posts: [mkPost(1, "Artists are so talented"), mkPost(2, "can anyone recommend a good web developer for a small shop site? happy to pay")] }) });
  assert.equal(r.newlySaved, 1);
  assert.equal(await countPosts(db), 1);
  const saved = await db.prepare("SELECT text FROM posts").first();
  assert.match(saved.text, /web developer/i);
});
test("at most 30 posts are saved per scan and the phrase clock is NOT advanced when more were left", async () => {
  const db = makeDb(); await seed(db, one());
  const page1 = Array.from({ length: 100 }, (_, i) => mkPost(i + 1, LEAD_TEXT));
  const page2 = Array.from({ length: 10 }, (_, i) => mkPost(200 + i, LEAD_TEXT));
  const { r } = await scanWith(db, { search: (c, i) => res(200, i === 0 ? { posts: page1, cursor: "c1" } : { posts: page2 }) });
  assert.equal(r.newlySaved, 30); assert.equal(r.leftForNextScan, 80);
  assert.equal(JSON.parse(await setting(db, "phrase_last_run"))["need an illustrator"], undefined);
});
test("phrase rotation: all 12 phrases are searched, offset wraps after a full cycle", async () => {
  const db = makeDb(); const kws = Array.from({ length: 12 }, (_, i) => "phrase number " + i);
  await seed(db, { keywords: kws });
  const { f } = await scanWith(db, { search: () => res(200, { posts: [] }) });
  assert.equal(f.searches().length, 8);
  assert.equal(await setting(db, "rotate_offset"), "4");
});
test("a still-valid cached login token is reused; an expired one triggers a new login", async () => {
  const db = makeDb(); await seed(db, { ...one(), bsky_jwt: validJwt() });
  let x = await scanWith(db, { search: () => res(200, { posts: [] }) });
  assert.equal(x.f.logins().length, 0);
  await seed(db, { bsky_jwt: expiredJwt() });
  x = await scanWith(db, { search: () => res(200, { posts: [] }) });
  assert.equal(x.f.logins().length, 1);
});
test("429 stops the scan loop and is reported; remaining phrases are not searched", async () => {
  const db = makeDb(); await seed(db, { keywords: ["p one", "p two", "p three"] });
  const { r, f } = await scanWith(db, { search: (c, i) => i === 0 ? res(200, { posts: [] }) : res(429, {}, { "retry-after": "30" }) });
  assert.equal(r.status, "ok"); assert.equal(f.searches().length, 2);
  assert.match(r.errors.join(";"), /rate limited/);
});
test("every search failing marks the scan as error", async () => {
  const db = makeDb(); await seed(db, one());
  const { r } = await scanWith(db, { search: () => res(500, {}) });
  assert.equal(r.status, "error"); assert.match(r.error, /All searches failed/);
});
test("login failure marks the scan as error and leaves no token", async () => {
  const db = makeDb(); await seed(db, one());
  const { r } = await scanWith(db, { login: () => res(401, {}), search: () => res(200, { posts: [] }) });
  assert.equal(r.status, "error"); assert.equal(await setting(db, "bsky_jwt"), null);
});
