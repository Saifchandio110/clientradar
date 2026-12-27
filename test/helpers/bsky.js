// Fake Bluesky for scanner tests. Replaces globalThis.fetch and records every call.
export function fakeJwt(expSeconds) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return b64({ alg: "none" }) + "." + b64({ exp: expSeconds }) + ".sig";
}
export const validJwt = () => fakeJwt(Math.floor(Date.now() / 1000) + 7200);
export const expiredJwt = () => fakeJwt(Math.floor(Date.now() / 1000) - 60);

export function res(status, body, headers) {
  const h = Object.assign({}, headers || {});
  return { ok: status >= 200 && status < 300, status: status, headers: { get: (k) => h[String(k).toLowerCase()] ?? null }, json: async () => { if (body === undefined) throw new Error("no body"); return body; } };
}

export function mkPost(n, text, opts) {
  const o = opts || {};
  return {
    uri: "at://did:plc:test" + (o.did || "x") + "/app.bsky.feed.post/" + n,
    cid: "cid" + n,
    author: { handle: o.handle || ("user" + n + ".bsky.social"), displayName: o.displayName || "" },
    record: { text: text, createdAt: o.createdAt || new Date().toISOString(), reply: o.reply },
    indexedAt: new Date().toISOString()
  };
}
export const LEAD_TEXT = "Looking for an illustrator to design my book cover, budget around $300. DM me your portfolio!";

// handlers: { search(url, callIndex) -> response, login() -> response }
export function installFetch(handlers) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const call = { url: url.toString(), path: url.pathname, params: Object.fromEntries(url.searchParams), method: (init && init.method) || "GET", headers: (init && init.headers) || {}, signal: init && init.signal };
    calls.push(call);
    if (url.pathname.endsWith("createSession")) return handlers.login ? handlers.login(call) : res(200, { accessJwt: validJwt() });
    if (url.pathname.endsWith("searchPosts")) {
      const idx = calls.filter((c) => c.path.endsWith("searchPosts")).length - 1;
      return handlers.search(call, idx);
    }
    return res(404, {});
  };
  return { calls: calls, searches: () => calls.filter((c) => c.path.endsWith("searchPosts")), logins: () => calls.filter((c) => c.path.endsWith("createSession")), restore: () => { globalThis.fetch = real; } };
}

export async function seed(db, obj) {
  for (const [k, v] of Object.entries(obj)) await db.prepare("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, typeof v === "string" ? v : JSON.stringify(v)).run();
}
export const setting = async (db, k) => { const r = await db.prepare("SELECT value FROM settings WHERE key = ?1").bind(k).first(); return r ? r.value : null; };
export const countPosts = async (db) => (await db.prepare("SELECT COUNT(*) AS n FROM posts").first()).n;
export const ENV = { BSKY_IDENTIFIER: "fabianadraws.bsky.social", BSKY_APP_PASSWORD: "app-pass" };

// A fake search index holding a fixed set of posts (newest first), honouring since / until / limit / cursor like Bluesky.
// until is exclusive, since is inclusive. spec: [{ text, ... }] index 0 = newest, one post per minute going back.
export function corpus(specs, opts) {
  const base = (opts && opts.base) || Date.now() - 60000;
  const posts = specs.map((sp, i) => {
    const iso = new Date(base - i * 60000).toISOString();
    return { uri: "at://did:plc:corpus/app.bsky.feed.post/" + i, cid: "c" + i, author: { handle: "u" + i + ".bsky.social", displayName: "" }, record: { text: sp, createdAt: iso }, indexedAt: iso };
  });
  const search = (call) => {
    const p = call.params;
    const lo = p.since ? Date.parse(p.since) : -Infinity, hi = p.until ? Date.parse(p.until) : Infinity;
    const inRange = posts.filter((x) => { const t = Date.parse(x.indexedAt); return t >= lo && t < hi; });
    const limit = Number(p.limit || 25), off = p.cursor ? Number(p.cursor) : 0;
    const page = inRange.slice(off, off + limit);
    const more = off + limit < inRange.length;
    return res(200, more ? { posts: page, cursor: String(off + limit) } : { posts: page });
  };
  return { posts: posts, search: search };
}

// SIMULATED search index with independent createdAt / indexedAt per post. `model` says which timestamp the
// pretend server filters and sorts on for since/until: "sortAt" (= the earlier of the two, as the lexicon hints),
// "indexedAt", "createdAt", or "later" (the later of the two: not suggested by the docs, included as an adversarial case). Semantics follow the published lexicon: since inclusive, until exclusive, sort=latest.
// This is a simulation of DOCUMENTED behaviour, not a recording of the live service.
export function timedCorpus(entries, model) {
  const posts = entries.map((e, i) => ({
    uri: "at://did:plc:timed/app.bsky.feed.post/" + i, cid: "t" + i,
    author: { handle: "t" + i + ".bsky.social", displayName: "" },
    record: { text: e.text, createdAt: new Date(e.createdAt).toISOString() },
    indexedAt: new Date(e.indexedAt).toISOString()
  }));
  const F = (p) => { const c = Date.parse(p.record.createdAt), x = Date.parse(p.indexedAt); return model === "indexedAt" ? x : model === "createdAt" ? c : model === "later" ? Math.max(c, x) : Math.min(c, x); };
  const sorted = posts.slice().sort((a, b) => F(b) - F(a) || (a.uri < b.uri ? -1 : 1));
  const search = (call) => {
    const p = call.params;
    const lo = p.since ? Date.parse(p.since) : -Infinity, hi = p.until ? Date.parse(p.until) : Infinity;
    const inRange = sorted.filter((x) => F(x) >= lo && F(x) < hi);
    const limit = Number(p.limit || 25), off = p.cursor ? Number(p.cursor) : 0;
    const more = off + limit < inRange.length;
    const body = { posts: inRange.slice(off, off + limit) }; if (more) body.cursor = String(off + limit);
    return res(200, body);
  };
  return { posts: posts, search: search };
}
// deterministic pseudo-random numbers so scenarios are repeatable
export function lcg(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
