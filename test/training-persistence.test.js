import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { makeDb } from "./helpers/d1.js";
import { buildStyleProfile, saveTrainingExamples, getTrainingStyleProfile, countTrainingExamples, pruneUnavailableTrainingParents } from "../src/training.js";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../migrations/0003_training_examples.sql", import.meta.url), "utf8");
const sourceMigration = readFileSync(new URL("../migrations/0004_training_source_handle.sql", import.meta.url), "utf8");
const sample = [
  {
    uri: "at://did:plc:a/app.bsky.feed.post/1",
    text: "Hey! I can help with that. What style are you looking for?",
    createdAt: "2026-12-20T12:00:00.000Z",
    parent: { uri: "at://did:plc:b/app.bsky.feed.post/p", text: "Need a website.", authorHandle: "client.bsky.social" },
    root: null,
    sourceHandle: "twylx.bsky.social"
  },
  {
    uri: "at://did:plc:a/app.bsky.feed.post/2",
    text: "Sure, send me the details and I'll take a look.",
    createdAt: "2026-12-21T12:00:00.000Z",
    sourceHandle: "artspaper.bsky.social",
    parent: null,
    root: null
  }
];

function dbWithMigration() {
  const db = makeDb();
  db._sqlite.exec(migration);
  db._sqlite.exec(sourceMigration);
  return db;
}

test("training migration is safe on live schema and creates an idempotent examples table", () => {
  const db = makeDb();
  db._sqlite.exec(migration);
  db._sqlite.exec(migration);
  db._sqlite.exec(sourceMigration);
  const tables = db._sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((x) => x.name);
  assert.ok(tables.includes("training_examples"));
});

test("training examples persist with parent/root context and duplicate URIs are ignored", async () => {
  const db = dbWithMigration();
  const first = await saveTrainingExamples(db, sample, new Date("2026-12-26T00:00:00.000Z"));
  const second = await saveTrainingExamples(db, sample, new Date("2026-12-27T00:00:00.000Z"));
  assert.deepEqual(first, { fetched: 2, inserted: 2 });
  assert.deepEqual(second, { fetched: 2, inserted: 0 });
  const row = await db.prepare("SELECT * FROM training_examples WHERE uri = ?").bind(sample[0].uri).first();
  assert.equal(row.parent_text, "Need a website.");
  assert.equal(row.parent_author_handle, "client.bsky.social");
  assert.equal(row.source_handle, "twylx.bsky.social");
  assert.equal(await countTrainingExamples(db), 2);
});

test("style profile is deterministic in its metrics and reports empty samples safely", () => {
  const profile = buildStyleProfile(sample);
  assert.equal(profile.sampleCount, 2);
  assert.equal(profile.signals.greeting, 0.5);
  assert.equal(profile.signals.question, 0.5);
  assert.equal(profile.signals.exclamation, 0.5);
  const empty = buildStyleProfile([]);
  assert.equal(empty.sampleCount, 0);
  assert.equal(empty.avgWordsPerSentence, 0);
});

test("profile reads only stored reply text and caps analysis at 500 samples", async () => {
  const db = dbWithMigration();
  const many = Array.from({ length: 501 }, (_, i) => ({
    uri: `at://did:plc:bulk/app.bsky.feed.post/${i + 1}`,
    text: i === 500 ? "latest sample marker" : "older sample",
    createdAt: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString()
  }));
  await saveTrainingExamples(db, many);
  const profile = await getTrainingStyleProfile(db);
  assert.equal(profile.sampleCount, 500);
  assert.equal(profile.avgWordsPerReply, 2);
  assert.ok(profile.avgWordsPerReply > 0);
});

test("training sync endpoint is admin-protected and persists public examples only", async () => {
  const db = dbWithMigration();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("getAuthorFeed")) {
      return new Response(JSON.stringify({
        feed: [{
          post: {
            uri: sample[0].uri,
            author: { handle: "twylx.bsky.social" },
            record: {
              text: sample[0].text,
              createdAt: sample[0].createdAt,
              reply: {
                parent: { uri: sample[0].parent.uri },
                root: { uri: sample[0].parent.uri }
              }
            }
          }
        }]
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({
      posts: [{
        uri: sample[0].parent.uri,
        author: { handle: "client.bsky.social" },
        record: { text: "Need a website." }
      }]
    }), { status: 200, headers: { "content-type": "application/json" } });
  };

  try {
    const env = { ADMIN_TOKEN: "secret", DB: db, TRAINING_BSKY_HANDLES: "artspaper.bsky.social,twylx.bsky.social" };
    const denied = await worker.fetch(new Request("https://clientradar.test/api/training/sync", { method: "POST" }), env, {});
    assert.equal(denied.status, 401);
    const response = await worker.fetch(new Request("https://clientradar.test/api/training/sync?limit=10", {
      method: "POST",
      headers: { "x-admin-token": "secret" }
    }), env, {});
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.handles, ["artspaper.bsky.social", "twylx.bsky.social", "fabianadraws.bsky.social"]);
    assert.equal(body.inserted, 1);
    assert.equal(body.total, 1);
    assert.equal(body.profile.sampleCount, 1);
    assert.equal(await countTrainingExamples(db), 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("training profile endpoint returns aggregate profile and sample count", async () => {
  const db = dbWithMigration();
  await saveTrainingExamples(db, sample);
  const env = { ADMIN_TOKEN: "secret", DB: db };
  const response = await worker.fetch(new Request("https://clientradar.test/api/training/profile", {
    headers: { "x-admin-token": "secret" }
  }), env, {});
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.count, 2);
  assert.equal(body.profile.sampleCount, 2);
});


test("stored training examples endpoint filters by source and searches reply/context", async () => {
  const db = dbWithMigration();
  await saveTrainingExamples(db, sample);
  const env = { ADMIN_TOKEN: "secret", DB: db };
  const denied = await worker.fetch(new Request("https://clientradar.test/api/training/stored"), env, {});
  assert.equal(denied.status, 401);
  const response = await worker.fetch(new Request("https://clientradar.test/api/training/stored?source=twylx.bsky.social&q=website", {
    headers: { "x-admin-token": "secret" }
  }), env, {});
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.count, 1);
  assert.equal(body.examples.length, 1);
  assert.equal(body.examples[0].sourceHandle, "twylx.bsky.social");
  assert.equal(body.examples[0].parentText, "Need a website.");
  assert.equal(body.sourceCounts.length, 2);
});


test("sync cleanup removes stored examples with missing or deleted direct parents", async () => {
  const db = dbWithMigration();
  await saveTrainingExamples(db, sample);
  const checked = await pruneUnavailableTrainingParents(db, async (input) => {
    const url = new URL(String(input));
    const uris = url.searchParams.getAll("uris");
    return new Response(JSON.stringify({ posts: uris.includes(sample[0].parent.uri) ? [
      { uri: sample[0].parent.uri, author: { handle: "client.bsky.social" }, record: { text: "Need a website." } }
    ] : [] }), { status: 200, headers: { "content-type": "application/json" } });
  });
  assert.deepEqual(checked, { checked: 2, deleted: 1 });
  assert.equal(await countTrainingExamples(db), 1);
  const remaining = await db.prepare("SELECT uri FROM training_examples").all();
  assert.deepEqual(remaining.results.map((x) => x.uri), [sample[0].uri]);
});
