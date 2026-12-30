// Server-side Bluesky helpers for ClientRadar 2.0. READ-ONLY: nothing in this file can post.
export const PUBLIC_APPVIEW = "https://public.api.bsky.app/xrpc";
export const PDS = "https://bsky.social/xrpc";
export const DEFAULT_TRAINING_HANDLES = ["artspaper.bsky.social", "twylx.bsky.social"];
// Backwards-compatible export for callers that still need one default.
export const DEFAULT_TRAINING_HANDLE = DEFAULT_TRAINING_HANDLES[1];

async function getJson(fetchImpl, url, headers) {
  let res;
  const request = fetchImpl || fetch;
  try { res = await request(url, { headers: headers || {} }); } catch (e) { return { ok: false, status: 0, error: "network error" }; }
  if (!res.ok) return { ok: false, status: res.status, error: "HTTP " + res.status };
  const data = await res.json().catch(() => null);
  return data ? { ok: true, status: res.status, data: data } : { ok: false, status: res.status, error: "invalid JSON" };
}

// Public replies written by one training account (posts_with_replies includes replies).
// Walk older pages as well as the newest page so training is not limited to the latest 50 posts.
// The hard page cap keeps each cron run bounded; repeated runs are idempotent in D1.
export async function fetchTrainingReplies(handle, limit, fetchImpl, maxPages) {
  const normalized = String(handle || "").trim().replace(/^@/, "").toLowerCase();
  const pageLimit = Math.max(1, Math.min(100, Number(limit) || 50));
  const pageCap = Math.max(1, Math.min(25, Number(maxPages) || 10));
  const replies = [];
  const seenCursors = new Set();
  let cursor = null;
  let status = 200;
  let pagesFetched = 0;

  while (pagesFetched < pageCap) {
    const u = new URL(PUBLIC_APPVIEW + "/app.bsky.feed.getAuthorFeed");
    u.searchParams.set("actor", normalized);
    u.searchParams.set("filter", "posts_with_replies");
    u.searchParams.set("limit", String(pageLimit));
    if (cursor) u.searchParams.set("cursor", cursor);
    const r = await getJson(fetchImpl, u.toString());
    if (!r.ok) return { ...r, replies, pagesFetched };
    status = r.status;
    pagesFetched++;
    const feed = Array.isArray(r.data.feed) ? r.data.feed : [];
    replies.push(...feed
      .filter((i) => i && i.post && i.post.record && i.post.record.reply && i.post.author && String(i.post.author.handle).toLowerCase() === normalized)
      .map((i) => ({
        uri: i.post.uri,
        text: String(i.post.record.text || ""),
        createdAt: i.post.record.createdAt || null,
        sourceHandle: normalized,
        parentUri: i.post.record.reply.parent && i.post.record.reply.parent.uri,
        rootUri: i.post.record.reply.root && i.post.record.reply.root.uri
      })));
    const next = typeof r.data.cursor === "string" ? r.data.cursor : null;
    if (!next || seenCursors.has(next)) break;
    seenCursors.add(next);
    cursor = next;
  }
  return { ok: true, status, replies, pagesFetched, hasMore: Boolean(cursor) && pagesFetched >= pageCap };
}

// Fetch public context for a bounded set of post URIs. This never logs in or writes to Bluesky.
export async function fetchPostsByUris(uris, fetchImpl) {
  const unique = [...new Set((Array.isArray(uris) ? uris : []).filter((u) => typeof u === "string" && u.startsWith("at://")))];
  const posts = [];
  for (let i = 0; i < unique.length; i += 25) {
    const u = new URL(PUBLIC_APPVIEW + "/app.bsky.feed.getPosts");
    for (const uri of unique.slice(i, i + 25)) u.searchParams.append("uris", uri);
    const r = await getJson(fetchImpl, u.toString());
    if (!r.ok) return { ok: false, status: r.status, error: r.error, posts: posts };
    for (const p of (Array.isArray(r.data.posts) ? r.data.posts : [])) posts.push({
      uri: p.uri,
      text: String((p.record && p.record.text) || ""),
      authorHandle: (p.author && p.author.handle) || null,
      authorName: (p.author && p.author.displayName) || null,
      createdAt: (p.record && p.record.createdAt) || null
    });
  }
  return { ok: true, status: 200, posts: posts };
}

// Collect from multiple accounts, then fetch all parent/root context in shared batches.
export async function fetchTrainingExamplesForHandles(handles, limit, fetchImpl) {
  const normalized = [...new Set((Array.isArray(handles) ? handles : [handles])
    .map((h) => String(h || "").trim().replace(/^@/, "").toLowerCase())
    .filter(Boolean))];
  if (!normalized.length) return { ok: false, status: 400, error: "No training handles configured." };
  const feeds = await Promise.all(normalized.map((h) => fetchTrainingReplies(h, limit, fetchImpl)));
  const successful = feeds.filter((x) => x.ok);
  if (!successful.length) return { ok: false, status: feeds[0] && feeds[0].status || 502, error: "All training account feeds failed.", sourceErrors: feeds.map((x, i) => ({ handle: normalized[i], error: x.error || null })) };
  const replies = successful.flatMap((x) => x.replies || []);
  const context = await fetchPostsByUris(replies.flatMap((x) => [x.parentUri, x.rootUri]), fetchImpl);
  // If context lookup fails, do not silently treat missing posts as deleted.
  if (!context.ok) return { ok: false, status: context.status || 502, error: context.error || "Could not verify reply parent posts.", contextError: context.error };
  const byUri = new Map((context.posts || []).map((p) => [p.uri, p]));
  // A reply is useful training data only when its direct parent still exists.
  const availableReplies = replies.filter((reply) => reply.parentUri && byUri.has(reply.parentUri));
  return {
    ok: true,
    status: 200,
    handles: normalized,
    examples: availableReplies.map((reply) => ({
      uri: reply.uri,
      text: reply.text,
      createdAt: reply.createdAt,
      sourceHandle: reply.sourceHandle,
      parentUri: reply.parentUri,
      parent: byUri.get(reply.parentUri) || null,
      root: byUri.get(reply.rootUri) || null
    })),
    contextError: null,
    filteredMissingParents: replies.length - availableReplies.length,
    sourceErrors: feeds.map((x, i) => x.ok ? null : ({ handle: normalized[i], error: x.error || "feed unavailable" })).filter(Boolean)
  };
}

// Single-handle compatibility wrapper.
export async function fetchTrainingExamples(handle, limit, fetchImpl) {
  return fetchTrainingExamplesForHandles([handle], limit, fetchImpl);
}

// Can the original post a reply was written under be retrieved?
export async function fetchPostByUri(uri, fetchImpl) {
  const r = await fetchPostsByUris([uri], fetchImpl);
  if (!r.ok) return r;
  return { ok: true, status: r.status, found: r.posts.length > 0 };
}

// Logs in as the OUTREACH account, checks it is the right account, reads notifications (reply monitoring),
// then logs out again. Tokens are never returned, stored, or logged.
export async function checkOutreachAccess(env, trainingHandle, fetchImpl) {
  const out = { configured: false, loginOk: false, handle: null, handleIsNotTraining: false, canListNotifications: false, error: null };
  if (!env.OUTREACH_BSKY_IDENTIFIER || !env.OUTREACH_BSKY_APP_PASSWORD) { out.error = "OUTREACH_BSKY_IDENTIFIER / OUTREACH_BSKY_APP_PASSWORD are not set."; return out; }
  out.configured = true;
  let res;
  try {
    res = await fetchImpl(PDS + "/com.atproto.server.createSession", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ identifier: env.OUTREACH_BSKY_IDENTIFIER, password: env.OUTREACH_BSKY_APP_PASSWORD })
    });
  } catch (e) { out.error = "Could not reach Bluesky."; return out; }
  if (!res.ok) { out.error = "Outreach login failed (HTTP " + res.status + ")."; return out; }
  const s = await res.json().catch(() => null);
  if (!s || !s.accessJwt) { out.error = "Unexpected login response."; return out; }
  out.loginOk = true;
  out.handle = s.handle || null;
  const trainingHandles = Array.isArray(trainingHandle) ? trainingHandle : [trainingHandle];
  out.handleIsNotTraining = !trainingHandles.some((h) => String(s.handle || "").toLowerCase() === String(h || "").toLowerCase());
  if (out.handleIsNotTraining) {
    const n = await getJson(fetchImpl, PDS + "/app.bsky.notification.listNotifications?limit=1", { authorization: "Bearer " + s.accessJwt });
    out.canListNotifications = n.ok;
  } else {
    out.error = "Outreach credentials belong to a TRAINING account. Refusing to use them.";
  }
  try {
    if (s.refreshJwt) await fetchImpl(PDS + "/com.atproto.server.deleteSession", { method: "POST", headers: { authorization: "Bearer " + s.refreshJwt } });
  } catch (e) {}
  return out;
}


// Publish one user-approved reply from the dedicated outreach account.
// This is intentionally separate from the read-only training helpers above.
export async function publishApprovedReply(env, parentUri, text, fetchImpl) {
  const request = fetchImpl || fetch;
  if (!env.OUTREACH_BSKY_IDENTIFIER || !env.OUTREACH_BSKY_APP_PASSWORD) {
    return { ok: false, error: "Outreach account credentials are not configured." };
  }
  let session = null;
  try {
    const login = await request(PDS + "/com.atproto.server.createSession", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ identifier: env.OUTREACH_BSKY_IDENTIFIER, password: env.OUTREACH_BSKY_APP_PASSWORD })
    });
    if (!login.ok) return { ok: false, error: "Could not sign in to the outreach account (HTTP " + login.status + ")." };
    session = await login.json().catch(() => null);
    if (!session || !session.accessJwt || !session.did || !session.handle) return { ok: false, error: "Bluesky returned an invalid outreach session." };
    const expectedHandle = String(env.OUTREACH_BSKY_HANDLE || "fabianadraws.bsky.social").replace(/^@/, "").toLowerCase();
    if (String(session.handle).toLowerCase() !== expectedHandle) {
      return { ok: false, error: "Safety check blocked posting: signed-in account is @" + session.handle + ", expected @" + expectedHandle + "." };
    }
    if (DEFAULT_TRAINING_HANDLES.includes(String(session.handle).toLowerCase())) {
      return { ok: false, error: "Safety check blocked posting from a training account." };
    }
    const lookup = new URL(PUBLIC_APPVIEW + "/app.bsky.feed.getPosts");
    lookup.searchParams.append("uris", parentUri);
    const parentRes = await request(lookup.toString());
    if (!parentRes.ok) return { ok: false, error: "Could not verify the original lead post (HTTP " + parentRes.status + ")." };
    const parentData = await parentRes.json().catch(() => null);
    const parent = parentData && Array.isArray(parentData.posts) ? parentData.posts[0] : null;
    if (!parent || !parent.cid || !parent.uri || !parent.record) return { ok: false, error: "The original post is unavailable or cannot be replied to." };
    const rootRef = parent.record.reply && parent.record.reply.root
      ? parent.record.reply.root
      : { uri: parent.uri, cid: parent.cid };
    if (!rootRef.uri || !rootRef.cid) return { ok: false, error: "Could not verify the reply thread root." };
    const created = await request(PDS + "/com.atproto.repo.createRecord", {
      method: "POST",
      headers: { authorization: "Bearer " + session.accessJwt, "content-type": "application/json" },
      body: JSON.stringify({
        repo: session.did,
        collection: "app.bsky.feed.post",
        record: {
          $type: "app.bsky.feed.post",
          text: text,
          createdAt: new Date().toISOString(),
          reply: {
            root: { uri: rootRef.uri, cid: rootRef.cid },
            parent: { uri: parent.uri, cid: parent.cid }
          }
        }
      })
    });
    const data = await created.json().catch(() => null);
    if (!created.ok || !data || !data.uri) return { ok: false, error: "Bluesky rejected the reply (HTTP " + created.status + ")." };
    return { ok: true, uri: data.uri, cid: data.cid, handle: session.handle };
  } catch (e) {
    return { ok: false, error: "Could not publish the approved reply. Please retry after checking the post status." };
  } finally {
    try {
      if (session && session.refreshJwt) await request(PDS + "/com.atproto.server.deleteSession", {
        method: "POST", headers: { authorization: "Bearer " + session.refreshJwt }
      });
    } catch (e) {}
  }
}
