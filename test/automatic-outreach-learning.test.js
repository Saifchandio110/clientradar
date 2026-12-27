import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/index.js";
import { makeDb } from "./helpers/d1.js";

const trainingMigration = readFileSync(new URL("../migrations/0003_training_examples.sql", import.meta.url), "utf8");
const sourceMigration = readFileSync(new URL("../migrations/0004_training_source_handle.sql", import.meta.url), "utf8");

test("scheduled sync automatically learns from both training accounts and the outreach account without approval", async () => {
  const db = makeDb();
  db._sqlite.exec(trainingMigration);
  db._sqlite.exec(sourceMigration);

  const realFetch = globalThis.fetch;
  const actors = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("getAuthorFeed")) {
      const actor = url.searchParams.get("actor");
      actors.push(actor);
      const slug = actor.split(".")[0];
      return new Response(JSON.stringify({
        feed: [{
          post: {
            uri: "at://did:plc:writer/app.bsky.feed.post/" + slug,
            author: { handle: actor, displayName: actor },
            record: {
              text: "Thanks for sharing this. I can help with the project.",
              createdAt: "2026-12-27T10:00:00.000Z",
              reply: {
                parent: { uri: "at://did:plc:client/app.bsky.feed.post/parent-" + slug },
                root: { uri: "at://did:plc:client/app.bsky.feed.post/root-" + slug }
              }
            }
          }
        }]
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.pathname.endsWith("getPosts")) {
      return new Response(JSON.stringify({
        posts: url.searchParams.getAll("uris").map((uri) => ({
          uri,
          author: { handle: "client.bsky.social", displayName: "Client" },
          record: { text: "Looking for help with a project.", createdAt: "2026-12-27T09:00:00.000Z" }
        }))
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("not found", { status: 404 });
  };

  try {
    const env = { DB: db, OUTREACH_BSKY_HANDLE: "fabianadraws.bsky.social" };
    const pending = [];
    await worker.scheduled({}, env, { waitUntil(promise) { pending.push(promise); } });
    await Promise.all(pending);

    assert.deepEqual(actors.sort(), [
      "artspaper.bsky.social",
      "fabianadraws.bsky.social",
      "twylx.bsky.social"
    ]);
    const first = await db.prepare("SELECT source_handle, COUNT(*) AS count FROM training_examples GROUP BY source_handle ORDER BY source_handle").all();
    assert.deepEqual(first.results.map((row) => ({ source_handle: row.source_handle, count: Number(row.count) })), [
      { source_handle: "artspaper.bsky.social", count: 1 },
      { source_handle: "fabianadraws.bsky.social", count: 1 },
      { source_handle: "twylx.bsky.social", count: 1 }
    ]);

    // A later cron run sees the same public replies but URI-based inserts remain idempotent.
    actors.length = 0;
    const secondPending = [];
    await worker.scheduled({}, env, { waitUntil(promise) { secondPending.push(promise); } });
    await Promise.all(secondPending);
    const total = await db.prepare("SELECT COUNT(*) AS count FROM training_examples").first();
    assert.equal(total.count, 3);
  } finally {
    globalThis.fetch = realFetch;
  }
});
