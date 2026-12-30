import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { fetchTrainingExamples, fetchTrainingExamplesForHandles, fetchPostsByUris } from "../src/integrations/bluesky.js";

const handle = "twylx.bsky.social";
const replyUri = "at://did:plc:saif/app.bsky.feed.post/reply1";
const parentUri = "at://did:plc:client/app.bsky.feed.post/parent1";
const rootUri = "at://did:plc:client/app.bsky.feed.post/root1";

function trainingFeed(forHandle = handle) {
  return {
    feed: [
      { post: {
        uri: replyUri,
        author: { handle: forHandle, displayName: "Training user" },
        record: {
          text: "Hey! I can help with that. What style are you looking for?",
          createdAt: "2026-12-20T12:00:00.000Z",
          reply: { parent: { uri: parentUri }, root: { uri: rootUri } }
        }
      } },
      { post: {
        uri: "at://did:plc:other/app.bsky.feed.post/not-mine",
        author: { handle: "someoneelse.bsky.social" },
        record: { text: "Not the training account", reply: { parent: { uri: parentUri }, root: { uri: rootUri } } }
      } }
    ]
  };
}

function installTrainingFetch() {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push({ url, method: (init && init.method) || "GET" });
    if (url.pathname.endsWith("getAuthorFeed")) return {
      ok: true, status: 200, json: async () => trainingFeed()
    };
    if (url.pathname.endsWith("getPosts")) return {
      ok: true, status: 200,
      json: async () => ({ posts: [
        { uri: parentUri, author: { handle: "client.bsky.social", displayName: "Client" }, record: { text: "Looking for someone to build a portfolio website.", createdAt: "2026-12-20T11:00:00.000Z" } },
        { uri: rootUri, author: { handle: "client.bsky.social", displayName: "Client" }, record: { text: "I am starting a small business.", createdAt: "2026-12-20T10:00:00.000Z" } }
      ] })
    };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test("training examples include own reply text plus parent and root context, without login or writes", async () => {
  const f = installTrainingFetch();
  try {
    const result = await fetchTrainingExamples(handle, 10);
    assert.equal(result.ok, true);
    assert.equal(result.examples.length, 1);
    assert.equal(result.examples[0].text, "Hey! I can help with that. What style are you looking for?");
    assert.equal(result.examples[0].parent.text, "Looking for someone to build a portfolio website.");
    assert.equal(result.examples[0].parent.authorHandle, "client.bsky.social");
    assert.equal(result.examples[0].root.text, "I am starting a small business.");
    assert.equal(f.calls.length, 2);
    assert.ok(f.calls.every((c) => c.method === "GET"));
    assert.ok(!f.calls.some((c) => /createSession|createRecord|deleteSession/.test(c.url.pathname)));
  } finally { f.restore(); }
});

test("training feed limit is clamped and only replies authored by the configured handle are included", async () => {
  const f = installTrainingFetch();
  try {
    const result = await fetchTrainingExamples(handle, 1000);
    const feedCall = f.calls.find((c) => c.url.pathname.endsWith("getAuthorFeed"));
    assert.equal(feedCall.url.searchParams.get("limit"), "100");
    assert.equal(result.examples.length, 1);
  } finally { f.restore(); }
});

test("training examples endpoint requires the admin token and is read-only", async () => {
  const f = installTrainingFetch();
  try {
    const env = { ADMIN_TOKEN: "test-secret", DB: {}, TRAINING_BSKY_HANDLES: handle };
    const denied = await worker.fetch(new Request("https://clientradar.test/api/training/examples"), env, {});
    assert.equal(denied.status, 401);
    const response = await worker.fetch(new Request("https://clientradar.test/api/training/examples?limit=10", {
      headers: { "x-admin-token": "test-secret" }
    }), env, {});
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.readOnly, true);
    assert.deepEqual(body.handles, [handle, "fabianadraws.bsky.social"]);
    assert.equal(body.count, 1);
    assert.equal(body.examples[0].parent.text, "Looking for someone to build a portfolio website.");
    assert.ok(f.calls.every((c) => c.method === "GET"));
  } finally { f.restore(); }
});


test("two configured training accounts are combined and each reply keeps its source handle", async () => {
  const real = globalThis.fetch;
  const actors = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("getAuthorFeed")) {
      const actor = url.searchParams.get("actor");
      actors.push(actor);
      const feed = trainingFeed(actor);
      feed.feed[0].post.uri = "at://did:plc:saif/app.bsky.feed.post/" + actor.split(".")[0];
      return { ok: true, status: 200, json: async () => feed };
    }
    if (url.pathname.endsWith("getPosts")) return {
      ok: true, status: 200, json: async () => ({ posts: [
        { uri: parentUri, author: { handle: "client.bsky.social" }, record: { text: "Looking for help." } },
        { uri: rootUri, author: { handle: "client.bsky.social" }, record: { text: "Project context." } }
      ] })
    };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  try {
    const handles = ["@artspaper.bsky.social", "@twylx.bsky.social"];
    const result = await fetchTrainingExamplesForHandles(handles, 10);
    assert.equal(result.ok, true);
    assert.deepEqual(result.handles, ["artspaper.bsky.social", "twylx.bsky.social"]);
    assert.deepEqual(actors.sort(), ["artspaper.bsky.social", "twylx.bsky.social"]);
    assert.equal(result.examples.length, 2);
    assert.deepEqual(result.examples.map((x) => x.sourceHandle).sort(), ["artspaper.bsky.social", "twylx.bsky.social"]);
  } finally { globalThis.fetch = real; }
});

test("public post context is fetched in batches of at most 25 URIs", async () => {
  const calls = [];
  const f = async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    return {
      ok: true, status: 200,
      json: async () => ({ posts: url.searchParams.getAll("uris").map((uri) => ({
        uri, author: { handle: "client.bsky.social" }, record: { text: "Context" }
      })) })
    };
  };
  const uris = Array.from({ length: 51 }, (_, i) => "at://did:plc:test/app.bsky.feed.post/" + i);
  const result = await fetchPostsByUris(uris, f);
  assert.equal(result.ok, true);
  assert.equal(result.posts.length, 51);
  assert.deepEqual(calls.map((u) => u.searchParams.getAll("uris").length), [25, 25, 1]);
});


test("training replies with deleted or unavailable direct parents are excluded", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("getAuthorFeed")) return { ok: true, status: 200, json: async () => ({ feed: [
      { post: { uri: replyUri, author: { handle }, record: { text: "Reply whose parent was deleted", reply: { parent: { uri: parentUri }, root: { uri: rootUri } } } } }
    ] }) };
    if (url.pathname.endsWith("getPosts")) return { ok: true, status: 200, json: async () => ({ posts: [
      { uri: rootUri, author: { handle: "client.bsky.social" }, record: { text: "Root still exists" } }
    ] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  try {
    const result = await fetchTrainingExamples(handle, 10);
    assert.equal(result.ok, true);
    assert.equal(result.examples.length, 0);
    assert.equal(result.filteredMissingParents, 1);
  } finally { globalThis.fetch = real; }
});


test("training reply collection follows public AppView cursors to older pages", async () => {
  const calls = [];
  const result = await (async () => {
    const { fetchTrainingReplies } = await import("../src/integrations/bluesky.js");
    return fetchTrainingReplies(handle, 2, async (input) => {
      const url = new URL(String(input));
      calls.push(url);
      const page = calls.length;
      const post = {
        uri: "at://did:plc:saif/app.bsky.feed.post/page" + page,
        author: { handle },
        record: {
          text: "Training reply " + page,
          createdAt: "2026-12-20T12:00:00.000Z",
          reply: { parent: { uri: parentUri }, root: { uri: rootUri } }
        }
      };
      return {
        ok: true,
        status: 200,
        json: async () => ({ feed: [{ post }], ...(page === 1 ? { cursor: "older-page-token" } : {}) })
      };
    }, 5);
  })();
  assert.equal(result.ok, true);
  assert.equal(result.pagesFetched, 2);
  assert.equal(result.replies.length, 2);
  assert.equal(calls[0].searchParams.has("cursor"), false);
  assert.equal(calls[1].searchParams.get("cursor"), "older-page-token");
});
