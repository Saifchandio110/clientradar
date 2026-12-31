import { normalizePost } from "../public/bluesky.js";
import { scorePost, DEFAULT_KEYWORDS, DEFAULT_EXCLUDED, DEFAULT_MIN_SCORE, mergeKeywords } from "./scoring.js";
import { notifyNew } from "./push.js";

const PDS = "https://bsky.social/xrpc";
const PHRASES_PER_SCAN = 24;
const MAX_PAGES = 2;
const PAGE_LIMIT = 100;          // B5: Bluesky allows up to 100 results per page
const REQUEST_TIMEOUT_MS = 10000; // B8: never wait forever on Bluesky
const RETRY_DELAY_MS = 500;
const MAX_RETRIES_PER_SCAN = 3;   // B8: bounded, so retries cannot eat the Workers subrequest budget
const SHORT_WAIT_SEC = 5;         // B8: a Retry-After this short is waited out once
// B3 (older results beyond what one scan can read). The unread part of a busy phrase is kept as a list of TIME WINDOWS
// [a, b) per phrase in the `phrase_backfill` setting. Windows are only ever split in time and re-read; the scanner never
// computes "where the unread posts start" from post timestamps, because Bluesky filters since/until on its own timestamp
// (sortAt) that can differ from createdAt and indexedAt and is not precisely defined.
const BACKFILL_PAGES_PER_SCAN = 2;    // at most this many extra pages are read per scan for old windows
const BACKFILL_MAX_WINDOWS = 500;     // size cap of the pending list
const SEAM_OVERLAP_MS = 1000;         // neighbouring windows overlap by 1 s, so a post exactly on a seam is never missed
const MIN_SPLIT_WIDTH_MS = 10000;     // a window narrower than this that is still too full cannot be split further
const MIN_BACKOFF_SEC = 30;
const MAX_BACKOFF_SEC = 900;
// B1: error names Bluesky uses for a missing/expired login (older servers send these with HTTP 400).
const AUTH_ERRORS = ["ExpiredToken", "InvalidToken", "AuthenticationRequired", "AuthMissing"];
// Choose where to cut a window [a, b) that returned more results than we could read. `hint` (a guess from the posts read)
// is only used to make a good cut; it is ignored unless it lies in the middle half, and a cut is always strictly inside,
// so every split makes both parts at least 15% narrower and the process must end. Correctness never depends on the hint.
export function chooseSplit(a, b, hint) {
  const w = b - a;
  if (!(w >= MIN_SPLIT_WIDTH_MS)) return null;
  const lo = a + Math.floor(w / 4), hi = b - Math.floor(w / 4);
  return Number.isFinite(hint) && hint >= lo && hint <= hi ? Math.floor(hint) : a + Math.floor(w / 2);
}
// The two windows that replace [a, b) when it is cut at p. They overlap by SEAM_OVERLAP_MS; duplicates are removed by post address.
export function splitAt(a, b, p) { return [[a, p + SEAM_OVERLAP_MS], [p, b]]; }

// Tidy a phrase's pending windows. Two windows that overlap by more than the 1 s seam we create on purpose when splitting are
// redundant (typically: near-identical windows queued by consecutive scans), so they are replaced by their union, which covers
// both; a window inside another one is dropped. Never shrinks coverage: the union of the result contains the union of the input.
export function tidyWindows(list) {
  const out = list.map((w) => ({ ...w }));
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < out.length && !changed; i++) for (let j = i + 1; j < out.length && !changed; j++) {
      const x = out[i], y = out[j];
      if (x.phrase !== y.phrase) continue;
      const overlap = Math.min(x.b, y.b) - Math.max(x.a, y.a);
      const inside = (x.a <= y.a && x.b >= y.b) || (y.a <= x.a && y.b >= x.b);
      if (overlap > 2 * SEAM_OVERLAP_MS || inside) { out[i] = { phrase: x.phrase, a: Math.min(x.a, y.a), b: Math.max(x.b, y.b) }; out.splice(j, 1); changed = true; }
    }
  }
  return out;
}

// The part(s) of [a, b) that no pending window of the same phrase covers yet. Pieces overlap their neighbours by the seam.
// Used so a new window never duplicates, or glues back together, windows that were already split.
export function uncovered(a, b, covers) {
  let pieces = [[a, b]];
  for (const c of covers) {
    const next = [];
    for (const [pa, pb] of pieces) {
      if (c.b <= pa || c.a >= pb) { next.push([pa, pb]); continue; }
      if (c.a > pa) next.push([pa, Math.min(pb, c.a + SEAM_OVERLAP_MS)]);
      if (c.b < pb) next.push([Math.max(pa, c.b - SEAM_OVERLAP_MS), pb]);
    }
    pieces = next;
  }
  // Keep every positive-width remainder, including sub-2-second slivers. Dropping a
  // tiny uncovered interval is still data loss: an independent pending window does
  // not necessarily provide a seam-overlap guarantee for that interval.
  return pieces.filter(([pa, pb]) => pb > pa);
}

// Small seam so tests do not have to wait for real time.
export const deps = { sleep: (ms) => new Promise((r) => setTimeout(r, ms)), timeoutMs: REQUEST_TIMEOUT_MS };
const INSERT_CAP = 30;
const BLOCKED_AUTHORS = ["intentpond.bsky.social"];
const MAX_AGE_MS = 7 * 24 * 3600000;
const UPSERT = "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value";
const INSERT_POST = "INSERT INTO posts (uri, author_handle, author_name, text, url, created_at, detected_at, intent, score, category, reasons) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) ON CONFLICT(uri) DO NOTHING";

// fetch() that gives up after deps.timeoutMs instead of hanging the scan.
async function timedFetch(url, init) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs);
  try {
    return await fetch(url, Object.assign({}, init, { signal: ctl.signal }));
  } finally {
    clearTimeout(timer);
  }
}

// Login is deliberately NOT retried on transient errors (unlike searches). Bluesky allows only 30 logins per
// 5 minutes and 300 per day per account, and the outreach account is the same account, so a retry would spend
// scarce login budget. A failed login ends this scan with a clear error; the next scan (one minute later) tries again,
// and a good login is cached for about 2 hours.
export async function login(env) {
  let res;
  try {
    res = await timedFetch(PDS + "/com.atproto.server.createSession", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ identifier: env.BSKY_IDENTIFIER, password: env.BSKY_APP_PASSWORD })
    });
  } catch (e) {
    return { error: "Could not reach Bluesky to log in." };
  }
  if (res.status === 401 || res.status === 400) return { error: "Bluesky login failed. Check BSKY_IDENTIFIER and BSKY_APP_PASSWORD." };
  if (res.status === 429) return { error: "Bluesky login rate limited." };
  if (!res.ok) return { error: "Bluesky login returned HTTP " + res.status + "." };
  const data = await res.json().catch(() => null);
  if (!data || !data.accessJwt) return { error: "Bluesky login response was unexpected." };
  return { jwt: data.accessJwt };
}

// Re-use the Bluesky login for up to ~2 hours instead of logging in on every scan.
// Bluesky only allows about 300 logins per day, and a scan every 2 minutes would go over that.
async function getSession(env, db) {
  try {
    const row = await db.prepare("SELECT value FROM settings WHERE key = 'bsky_jwt'").first();
    if (row && row.value) {
      const jwt = row.value;
      const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      const exp = JSON.parse(atob(part + "=".repeat((4 - part.length % 4) % 4))).exp * 1000;
      if (Number.isFinite(exp) && exp - Date.now() > 10 * 60000) return { jwt: jwt };
    }
  } catch (e) {}
  const fresh = await login(env);
  if (fresh.jwt) {
    try { await db.prepare(UPSERT).bind("bsky_jwt", fresh.jwt).run(); } catch (e) {}
  }
  return fresh;
}

function parseList(v, fallback, allowEmpty) {
  try {
    const x = JSON.parse(v);
    if (Array.isArray(x) && (allowEmpty || x.length)) return x.map(String);
  } catch (e) {}
  return fallback;
}

async function loadSettings(db) {
  const { results } = await db.prepare("SELECT key, value FROM settings").all();
  const m = {};
  for (const r of results) m[r.key] = r.value;
  const min = Number(m.min_score);
  let last = {};
  try { last = JSON.parse(m.phrase_last_run || "{}") || {}; } catch (e) {}
  return {
    keywords: mergeKeywords(parseList(m.keywords, DEFAULT_KEYWORDS, false)),
    excluded: parseList(m.excluded, DEFAULT_EXCLUDED, true),
    // Never go below the default: scores under 4 are the 'Low' junk leads.
    minScore: Math.max(DEFAULT_MIN_SCORE, m.min_score != null && Number.isFinite(min) ? min : DEFAULT_MIN_SCORE),
    offset: Number(m.rotate_offset) || 0,
    phraseLastRun: last,
    backoffUntil: Number(m.search_backoff_until) || 0,
    backfillTurn: Number(m.backfill_turn) || 0,
    backfill: (() => { try { const b = JSON.parse(m.phrase_backfill || "{}"); return b && typeof b === "object" && !Array.isArray(b) ? b : {}; } catch (e) { return {}; } })(),
    deleted: (() => { try { const d = JSON.parse(m.deleted_uris || "[]"); return new Set(Array.isArray(d) ? d : []); } catch (e) { return new Set(); } })()
  };
}

// One-time clean-up: when the scoring rules change, re-check posts already saved (except ones you saved yourself)
// so old junk leads disappear. Raise SCORING_VERSION whenever scoring.js changes in a big way.
const SCORING_VERSION = "5";
async function rescoreOnce(db, cfg) {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'scoring_version'").first();
  if (row && row.value === SCORING_VERSION) return;
  let lastId = 0;
  for (;;) {
    const { results } = await db.prepare("SELECT id, text, author_name FROM posts WHERE is_saved = 0 AND id > ?1 ORDER BY id LIMIT 1000").bind(lastId).all();
    if (!results.length) break;
    const stmts = [];
    for (const r of results) {
      lastId = r.id;
      const s = scorePost(r.text, cfg, { author_name: r.author_name });
      if (s.skip || s.role !== "buyer" || s.score <= 0 || s.score < cfg.minScore) stmts.push(db.prepare("DELETE FROM posts WHERE id = ?1").bind(r.id));
      else stmts.push(db.prepare("UPDATE posts SET intent = ?1, score = ?2, category = ?3, reasons = ?4 WHERE id = ?5").bind(s.intent, s.score, s.category, JSON.stringify(s.reasons), r.id));
    }
    for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
    if (results.length < 1000) break;
  }
  await db.prepare(UPSERT).bind("scoring_version", SCORING_VERSION).run();
}

// B6: a keyword goes into the query inside double quotes, so quotes/backslashes in it would break the query.
export function cleanPhrase(phrase) {
  return String(phrase).replace(/["\\]/g, " ").replace(/\s+/g, " ").trim();
}

// Retry-After is either a number of seconds or an HTTP date. Returns seconds, or null when absent/unreadable.
export function parseRetryAfter(v) {
  if (v == null || String(v).trim() === "") return null;
  const n = Number(v);
  if (Number.isFinite(n)) return n >= 0 ? n : null;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? Math.max(0, Math.ceil((t - Date.now()) / 1000)) : null;
}

async function searchPage(jwt, phrase, cursor, since, ctx, until) {
  const u = new URL(PDS + "/app.bsky.feed.searchPosts");
  if (phrase.startsWith("#")) {
    const tag = phrase.slice(1).replace(/[^A-Za-z0-9_]/g, "").slice(0, 60);
    if (!tag) return { error: "bad", message: "empty hashtag" };
    u.searchParams.set("q", "#" + tag);
    u.searchParams.set("tag", tag);
  } else {
    const clean = cleanPhrase(phrase);
    if (clean.length < 2) return { error: "bad_query", message: "keyword is empty after removing quote characters" };
    u.searchParams.set("q", clean);
  }
  u.searchParams.set("sort", "latest");
  u.searchParams.set("limit", String(PAGE_LIMIT));
  u.searchParams.set("lang", "en");
  u.searchParams.set("since", since);
  if (until) u.searchParams.set("until", until);
  if (cursor) u.searchParams.set("cursor", cursor);

  let res;
  for (let attempt = 0; ; attempt++) {
    let failure = null;
    try {
      res = await timedFetch(u.toString(), { headers: { authorization: "Bearer " + jwt } });
      if (res.status >= 500 && res.status <= 599) failure = { error: "http", message: "HTTP " + res.status };
    } catch (e) {
      failure = e && e.name === "AbortError" ? { error: "timeout", message: "timed out" } : { error: "network", message: "network error" };
    }
    if (!failure) break;
    // B8: retry a transient failure (timeout, network, 5xx) once, within a per-scan retry budget.
    if (attempt === 0 && ctx.retriesLeft > 0) { ctx.retriesLeft--; await deps.sleep(RETRY_DELAY_MS); continue; }
    return failure;
  }
  if (res.status === 429) {
    return { error: "rate_limit", message: "rate limited", retryAfterSec: parseRetryAfter(res.headers && res.headers.get ? res.headers.get("retry-after") : null) };
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const name = body && typeof body.error === "string" ? body.error : "";
    // B1: only a real login problem is an auth error. Any other 400 is a bad query for THIS phrase only.
    if (res.status === 401 || (res.status === 400 && AUTH_ERRORS.includes(name))) return { error: "auth", message: "HTTP " + res.status };
    if (res.status === 400) return { error: "bad_query", message: "HTTP 400" + (name ? " " + name : "") };
    return { error: "http", message: "HTTP " + res.status };
  }
  const data = await res.json().catch(() => null);
  if (!data) return { error: "parse", message: "invalid JSON" };
  const raw = Array.isArray(data.posts) ? data.posts : [];
  const posts = raw.map(normalizePost).filter(Boolean);
  // B4: report how many results the server really sent, before invalid ones are dropped.
  return { posts: posts, cursor: data.cursor || null, rawCount: raw.length };
}

// Remove posts that are already saved in the database, so we never show them twice.
async function onlyNew(db, items) {
  const have = new Set();
  const uris = items.map((x) => x.p.uri);
  for (let i = 0; i < uris.length; i += 90) {
    const chunk = uris.slice(i, i + 90);
    const { results } = await db.prepare("SELECT uri FROM posts WHERE uri IN (" + chunk.map(() => "?").join(",") + ")").bind(...chunk).all();
    for (const r of results) have.add(r.uri);
  }
  return items.filter((x) => !have.has(x.p.uri));
}

export async function runScan(env) {
  const db = env.DB;
  // B8: if Bluesky told us to slow down, do not call it again until that time has passed.
  try {
    const bo = await db.prepare("SELECT value FROM settings WHERE key = 'search_backoff_until'").first();
    const until = bo ? Number(bo.value) : 0;
    if (until > Date.now()) {
      return { status: "ok", skipped: true, reason: "Waiting out a Bluesky rate limit for " + Math.ceil((until - Date.now()) / 1000) + "s.", searches: 0, postsSeen: 0, uniquePosts: 0, newQualifying: 0, newlySaved: 0, leftForNextScan: 0, errors: [] };
    }
  } catch (e) {}
  const started = new Date().toISOString();
  const run = await db.prepare("INSERT INTO scan_runs (started_at, status) VALUES (?1, 'running')").bind(started).run();
  const runId = run.meta.last_row_id;
  let seen = 0, queriesRun = 0, newMatches = 0, candidates = 0, freshCount = 0;
  const errors = [];
  const cutoffMs = Date.now() - MAX_AGE_MS;
  const cutoffIso = new Date(cutoffMs).toISOString();

  try {
    const cfg = await loadSettings(db);
    try { await rescoreOnce(db, cfg); } catch (e) { errors.push("cleanup: " + String(e && e.message ? e.message : e).slice(0, 100)); }
    const session = await getSession(env, db);
    if (session.error) throw new Error(session.error);

    const n = cfg.keywords.length;
    const picks = [];
    for (let i = 0; i < Math.min(PHRASES_PER_SCAN, n); i++) picks.push(cfg.keywords[(cfg.offset + i) % n]);

    const found = new Map();
    const okPhrases = [];       // phrases whose first page worked (used to decide "every search failed")
    const completePhrases = []; // B2: phrases whose pages ALL worked: only these move their clock forward
    const gaps = [];            // B3: phrases whose newest results filled every page and more remained (older ones unread)
    const ctx = { retriesLeft: MAX_RETRIES_PER_SCAN };
    let rateWaitUsed = false;

    // Reads up to MAX_PAGES pages for one query window. Returns what happened; never throws.
    // abort = "rate_limit" | "auth" means the whole scan should stop.
    async function sweep(label, phrase, since, until, maxPages) {
      let cursor = null, firstOk = false, pagesOk = true, ended = false, abort = null, pagesUsed = 0;
      let minIndexed = Infinity, minCreated = Infinity, minSort = Infinity, newest = -Infinity; // timestamps seen in this sweep
      for (let page = 0; page < (maxPages || MAX_PAGES); page++) {
        pagesUsed++;
        let r = await searchPage(session.jwt, phrase, cursor, since, ctx, until);
        queriesRun++;
        // B8: a very short Retry-After is waited out once per scan, then that page is tried again.
        if (r.error === "rate_limit" && !rateWaitUsed && r.retryAfterSec != null && r.retryAfterSec <= SHORT_WAIT_SEC) {
          rateWaitUsed = true;
          await deps.sleep(r.retryAfterSec * 1000);
          r = await searchPage(session.jwt, phrase, cursor, since, ctx, until);
          queriesRun++;
        }
        if (r.error) {
          pagesOk = false;
          errors.push(label + ": " + r.message);
          if (r.error === "rate_limit") {
            // B8: remember when Bluesky said we may come back, so the next scans stay quiet until then.
            const wait = Math.min(MAX_BACKOFF_SEC, Math.max(MIN_BACKOFF_SEC, r.retryAfterSec != null ? r.retryAfterSec : 60));
            try { await db.prepare(UPSERT).bind("search_backoff_until", String(Date.now() + wait * 1000)).run(); } catch (e) {}
            abort = "rate_limit";
          } else if (r.error === "auth") {
            try { await db.prepare("DELETE FROM settings WHERE key = 'bsky_jwt'").run(); } catch (e) {}
            abort = "auth";
          }
          break; // bad_query / http / network / timeout / parse: skip this window only
        }
        if (page === 0) firstOk = true;
        for (const p of r.posts) {
          seen++; if (!found.has(p.uri)) found.set(p.uri, p);
          const ti = Date.parse(p.indexed_at), tc = Date.parse(p.created_at);
          if (Number.isFinite(ti) && ti < minIndexed) minIndexed = ti;
          if (Number.isFinite(tc) && tc < minCreated) minCreated = tc;
          const ts = Math.min(Number.isFinite(ti) ? ti : Infinity, Number.isFinite(tc) ? tc : Infinity);
          if (ts < minSort) minSort = ts;
          if (Number.isFinite(ti) && ti > newest) newest = ti;
          if (Number.isFinite(tc) && tc > newest) newest = tc;
        }
        cursor = r.cursor;
        // B4: judge "last page" by what the server really returned, not by what survived filtering.
        if (!cursor || r.rawCount < PAGE_LIMIT) { ended = true; break; }
      }
      // B3: if every page was full and a cursor was still left, older results exist that we did not read.
      // `hint` is only a guess for where to cut a window (see chooseSplit); it is never relied on for correctness.
      const known = [minIndexed, minCreated, minSort].filter(Number.isFinite);
      return { firstOk: firstOk, pagesOk: pagesOk, truncated: firstOk && pagesOk && !ended, pagesUsed: pagesUsed,
        hint: known.length ? Math.max(...known) : NaN, newest: newest, abort: abort };
    }

    let processed = 0, aborted = false;
    for (const phrase of picks) {
      const t = Date.parse(cfg.phraseLastRun[phrase]);
      const base = Number.isFinite(t) ? Math.max(t - 15 * 60000, cutoffMs) : cutoffMs;
      const since = new Date(base).toISOString();
      const out = await sweep(phrase, phrase, since, null);
      if (out.firstOk) okPhrases.push(phrase);
      if (out.abort) { aborted = true; break; }   // B7: an aborted phrase was not really searched, so it is not counted as done
      processed++;
      if (out.firstOk && out.pagesOk) completePhrases.push(phrase);
      if (out.truncated) gaps.push({ phrase: phrase, a: Date.parse(since), hint: out.hint, newest: out.newest });
    }

    // B3: pending older windows from earlier truncated scans, newest first, within a small page budget per scan.
    const iso = (ms) => new Date(ms).toISOString();
    const windows = [];
    for (const [ph, list] of Object.entries(cfg.backfill)) {
      if (!cfg.keywords.includes(ph) || !Array.isArray(list)) continue;   // keyword was removed: nothing to look for any more
      for (const w of list) {
        const wa = Array.isArray(w) ? Date.parse(w[0]) : NaN, wb = Array.isArray(w) ? Date.parse(w[1]) : NaN;
        if (Number.isFinite(wa) && Number.isFinite(wb) && wb > wa && wb > cutoffMs) windows.push({ phrase: ph, a: Math.max(wa, cutoffMs), b: wb });
      }
    }
    // Fair order. Turns alternate between "newest windows first" (fresh leads matter most) and "oldest windows first", so a
    // steady stream of new windows can never starve the old ones (which would also expire after 7 days) and vice versa.
    const turn = cfg.backfillTurn;
    windows.sort((x, y) => turn % 2 === 0 ? y.b - x.b : x.b - y.b);
    const outcomes = []; // { w, state: "done" | "split" | "abandon", parts }   (a window not listed here is left exactly as it was)
    let budget = BACKFILL_PAGES_PER_SCAN;
    for (const w of windows) {
      if (aborted || budget <= 0) break;
      const out = await sweep("backfill " + w.phrase, w.phrase, iso(w.a), iso(w.b), budget);
      budget -= Math.max(1, out.pagesUsed);
      if (out.abort) { aborted = true; break; }
      if (!out.firstOk || !out.pagesOk) continue;          // a failed read leaves the window as it is, to be tried again
      if (!out.truncated) { outcomes.push({ w: w, state: "done" }); continue; }
      const cut = chooseSplit(w.a, w.b, out.hint);
      if (cut === null) {
        outcomes.push({ w: w, state: "abandon" });
        errors.push("backfill " + w.phrase + ": more results than can be read within " + (MIN_SPLIT_WIDTH_MS / 1000) + "s around " + iso(w.a) + "; those older posts are skipped");
      } else outcomes.push({ w: w, state: "split", parts: splitAt(w.a, w.b, cut) });
    }
    if (okPhrases.length === 0) throw new Error("All searches failed: " + errors.join("; "));

    candidates = found.size;
    const keep = [];
    for (const p of found.values()) {
            if (BLOCKED_AUTHORS.includes(String(p.author_handle).toLowerCase())) continue;
      if (cfg.deleted.has(p.uri)) continue;
      const made = Date.parse(p.created_at);
      if (Number.isFinite(made) && made < cutoffMs) continue; // older than 7 days
      const s = scorePost(p.text, cfg, p);
      if (!s.skip && s.role === "buyer" && s.score > 0 && s.score >= cfg.minScore) keep.push({ p: p, s: s });
    }
        keep.sort((a, b) => (Date.parse(b.p.created_at) || 0) - (Date.parse(a.p.created_at) || 0));

    const fresh = keep.length ? await onlyNew(db, keep) : [];
    freshCount = fresh.length;
    const toInsert = fresh.slice(0, INSERT_CAP);
    const now = new Date().toISOString();
    if (toInsert.length) {
      const stmts = toInsert.map((x) => db.prepare(INSERT_POST).bind(
        x.p.uri, x.p.author_handle, x.p.author_name, x.p.text, x.p.url,
        x.p.created_at, now, x.s.intent, x.s.score, x.s.category, JSON.stringify(x.s.reasons)
      ));
      const res = await db.batch(stmts);
      newMatches = res.reduce((sum, r) => sum + (r.meta && r.meta.changes ? 1 : 0), 0);
            const inserted = toInsert.filter((x, i) => res[i].meta && res[i].meta.changes);
      await notifyNew(env, inserted);
    }

    // Only move the per-phrase clock forward when no new posts were left for the next scan.
    const complete = fresh.length <= INSERT_CAP;
    const state = cfg.phraseLastRun;

    // B3: pending windows change only when the whole scan was complete (nothing left over by the save cap), so posts found
    // by an old window can never be dropped; otherwise every window stays exactly as it was and is read again next scan.
    let finalWindows = windows.slice();
    if (complete) {
      for (const o of outcomes) {
        const i = finalWindows.indexOf(o.w);
        if (i < 0) continue;
        finalWindows.splice(i, 1);
        if (o.state !== "split") continue;
        if (finalWindows.length + 2 > BACKFILL_MAX_WINDOWS) {
          // Bounded on purpose, even if the server misbehaves: skip this window, visibly, instead of growing the list forever.
          errors.push("backfill " + o.w.phrase + ": pending list is full; the window starting " + iso(o.w.a) + " is skipped");
          continue;
        }
        for (const [pa, pb] of o.parts) finalWindows.push({ phrase: o.w.phrase, a: pa, b: pb });
      }
    }
    // A phrase whose newest results filled every page may advance its clock only if its unread older part is written down
    // as a window. The window is [clock start, newest post seen); posts newer than that are read by the next normal search.
    // If it cannot be written down (list full), the clock does NOT advance, so the posts stay reachable.
    let gapsQueued = 0;
    if (complete) for (const g of gaps) {
      if (completePhrases.indexOf(g.phrase) < 0) continue;
      const gb = Math.max(Date.parse(started), Number.isFinite(g.newest) ? g.newest : -Infinity) + SEAM_OVERLAP_MS;
      // only what no pending window of this phrase already covers (those windows stay exactly as they are)
      let parts = uncovered(g.a, gb, finalWindows.filter((w) => w.phrase === g.phrase));
      // good first cut: the newest posts were just read, so the rest is probably older than the hint
      if (parts.length === 1 && parts[0][0] === g.a && parts[0][1] === gb && Number.isFinite(g.hint) && g.hint > g.a + 2 * SEAM_OVERLAP_MS && g.hint < gb - 2 * SEAM_OVERLAP_MS) parts = splitAt(g.a, gb, Math.floor(g.hint));
      if (finalWindows.length + parts.length > BACKFILL_MAX_WINDOWS) {
        completePhrases.splice(completePhrases.indexOf(g.phrase), 1);
        errors.push(g.phrase + ": more results than one scan can read and the pending list is full; will retry the same window");
        continue;
      }
      for (const [pa, pb] of parts) finalWindows.push({ phrase: g.phrase, a: pa, b: pb });
      gapsQueued += parts.length;
    }
    finalWindows = tidyWindows(finalWindows);
    const finalBackfill = {};
    for (const w of finalWindows.slice().sort((x, y) => x.phrase < y.phrase ? -1 : x.phrase > y.phrase ? 1 : x.a - y.a)) (finalBackfill[w.phrase] = finalBackfill[w.phrase] || []).push([iso(w.a), iso(w.b)]);

    if (complete) for (const ph of completePhrases) state[ph] = started;
    // B7: advance the rotation by the phrases actually searched. A scan that stopped early (login or rate limit)
    // used to skip the phrases it never reached for a whole rotation; now they are first in line next time.
    const step = processed === picks.length ? PHRASES_PER_SCAN : processed;
    const writes = [
      db.prepare(UPSERT).bind("rotate_offset", String((cfg.offset + step) % n)),
      db.prepare(UPSERT).bind("phrase_last_run", JSON.stringify(state))
    ];
    const backfillJson = JSON.stringify(finalBackfill);
    if (windows.length > 0) writes.push(db.prepare(UPSERT).bind("backfill_turn", String(turn + 1)));
    if (backfillJson !== JSON.stringify(cfg.backfill)) writes.push(db.prepare(UPSERT).bind("phrase_backfill", backfillJson));
    await db.batch(writes);

    // Delete unsaved posts older than 7 days. Saved posts are always kept.
    await db.prepare("DELETE FROM posts WHERE is_saved = 0 AND created_at < ?1").bind(cutoffIso).run();

    await db.prepare("UPDATE scan_runs SET status = 'ok', finished_at = ?1, queries_run = ?2, posts_seen = ?3, new_matches = ?4, error = ?5 WHERE id = ?6")
      .bind(new Date().toISOString(), queriesRun, seen, newMatches, errors.length ? errors.join("; ").slice(0, 500) : null, runId).run();

    return { runId: runId, status: "ok", searches: queriesRun, postsSeen: seen, uniquePosts: candidates, newQualifying: freshCount, newlySaved: newMatches, leftForNextScan: Math.max(0, freshCount - INSERT_CAP), errors: errors, olderWindowsQueued: gapsQueued, olderWindowsPending: finalWindows.length };
  } catch (e) {
    const msg = String(e && e.message ? e.message : e).slice(0, 500);
    try {
      await db.prepare("UPDATE scan_runs SET status = 'error', finished_at = ?1, queries_run = ?2, posts_seen = ?3, error = ?4 WHERE id = ?5")
        .bind(new Date().toISOString(), queriesRun, seen, msg, runId).run();
    } catch (e2) {}
    return { runId: runId, status: "error", error: msg };
  }
}
