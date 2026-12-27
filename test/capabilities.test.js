import test from "node:test";
import assert from "node:assert/strict";
import { checkCapabilities } from "../src/capabilities.js";

const json = (data, ok = true, status = 200) => ({ ok, status, json: async () => data });
function fakeFetch(routes, calls) {
  return async (url, init) => {
    calls.push({ url: String(url), method: (init && init.method) || "GET" });
    for (const [frag, handler] of routes) if (String(url).includes(frag)) return handler(url, init);
    return json({}, false, 404);
  };
}
const trainingFeed = json({ feed: [{ post: { uri: "at://t/1", author: { handle: "twylx.bsky.social" }, record: { reply: { parent: { uri: "at://p/1" }, root: { uri: "at://p/1" } } } } }] });

test("reads training replies and original post without logging in, and never writes", async () => {
  const calls = [];
  const f = fakeFetch([["getAuthorFeed", () => trainingFeed], ["getPosts", () => json({ posts: [{ uri: "at://p/1" }] })]], calls);
  const r = await checkCapabilities({}, f);
  assert.equal(r.training.canReadReplies, true);
  assert.deepEqual(r.training.handles, ["artspaper.bsky.social", "twylx.bsky.social"]);
  assert.equal(r.training.canReadOriginalPost, true);
  assert.equal(r.publishingEnabled, false);
  assert.equal(r.outreach.configured, false);
  assert.ok(!calls.some((c) => c.url.includes("createRecord")));
  assert.ok(!calls.some((c) => c.url.includes("createSession")));
});
test("refuses outreach credentials that actually belong to the training account", async () => {
  const calls = [];
  const f = fakeFetch([["getAuthorFeed", () => trainingFeed], ["getPosts", () => json({ posts: [] })],
    ["createSession", () => json({ accessJwt: "A", refreshJwt: "R", handle: "Twylx.bsky.social" })], ["deleteSession", () => json({})]], calls);
  const r = await checkCapabilities({ OUTREACH_BSKY_IDENTIFIER: "i", OUTREACH_BSKY_APP_PASSWORD: "p" }, f);
  assert.equal(r.outreach.handleIsNotTraining, false);
  assert.equal(r.outreach.canListNotifications, false);
  assert.match(r.outreach.error, /TRAINING/);
  assert.ok(!calls.some((c) => c.url.includes("listNotifications")));
});
test("outreach account: login ok, notifications readable, session closed, no token in result", async () => {
  const calls = [];
  const f = fakeFetch([["getAuthorFeed", () => trainingFeed], ["getPosts", () => json({ posts: [{}] })],
    ["createSession", () => json({ accessJwt: "SECRET-A", refreshJwt: "SECRET-R", handle: "fabianadraws.bsky.social" })],
    ["listNotifications", () => json({ notifications: [] })], ["deleteSession", () => json({})]], calls);
  const r = await checkCapabilities({ OUTREACH_BSKY_IDENTIFIER: "i", OUTREACH_BSKY_APP_PASSWORD: "new", BSKY_APP_PASSWORD: "old" }, f);
  assert.equal(r.outreach.loginOk, true);
  assert.equal(r.outreach.canListNotifications, true);
  assert.equal(r.separation.outreachPasswordDiffersFromSearchPassword, true);
  assert.ok(calls.some((c) => c.url.includes("deleteSession")));
  assert.ok(!JSON.stringify(r).includes("SECRET"));
});
test("training account unreachable is reported, not thrown", async () => {
  const r = await checkCapabilities({}, async () => { throw new Error("down"); });
  assert.equal(r.training.canReadReplies, false);
  assert.ok(r.training.error);
});


test("refuses outreach credentials belonging to either training account", async () => {
  const calls = [];
  const f = fakeFetch([["getAuthorFeed", () => trainingFeed], ["getPosts", () => json({ posts: [] })],
    ["createSession", () => json({ accessJwt: "A", refreshJwt: "R", handle: "Artspaper.bsky.social" })], ["deleteSession", () => json({})]], calls);
  const r = await checkCapabilities({ OUTREACH_BSKY_IDENTIFIER: "i", OUTREACH_BSKY_APP_PASSWORD: "p" }, f);
  assert.equal(r.outreach.handleIsNotTraining, false);
  assert.match(r.outreach.error, /TRAINING/);
  assert.ok(!calls.some((c) => c.url.includes("listNotifications")));
});
