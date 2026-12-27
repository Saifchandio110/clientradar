import { fetchPostsByUris, fetchTrainingExamplesForHandles } from "./integrations/bluesky.js";

function words(text) {
  return String(text || "").trim().split(/\s+/).filter(Boolean);
}

function sentenceCount(text) {
  const matches = String(text || "").match(/[.!?]+(?:\s|$)/g);
  return Math.max(1, matches ? matches.length : 1);
}

export function buildStyleProfile(examples) {
  const rows = (Array.isArray(examples) ? examples : []).filter((x) => x && typeof x.text === "string" && x.text.trim());
  const texts = rows.map((x) => x.text.trim());
  const totalWords = texts.reduce((n, t) => n + words(t).length, 0);
  const totalSentences = texts.reduce((n, t) => n + sentenceCount(t), 0);
  const rate = (re) => rows.length ? Number((texts.filter((t) => re.test(t)).length / rows.length).toFixed(2)) : 0;
  const emojiCount = texts.reduce((n, t) => n + (t.match(/[\u{1F300}-\u{1FAFF}]/gu) || []).length, 0);
  const totalChars = texts.reduce((n, t) => n + t.length, 0);
  return {
    version: 1,
    sampleCount: rows.length,
    avgWordsPerReply: rows.length ? Number((totalWords / rows.length).toFixed(1)) : 0,
    avgWordsPerSentence: totalSentences ? Number((totalWords / totalSentences).toFixed(1)) : 0,
    avgCharactersPerReply: rows.length ? Number((totalChars / rows.length).toFixed(1)) : 0,
    signals: {
      english: rate(/\b(the|and|you|your|that|with|for)\b/i),
      casualContractions: rate(/\b(?:i'm|you're|it's|that's|don't|can't|i'll|we're)\b/i),
      greeting: rate(/^(?:hey|hi|hello|yo|howdy)\b/i),
      question: rate(/\?/),
      exclamation: rate(/!/),
      emoji: rows.length ? Number((emojiCount / rows.length).toFixed(2)) : 0
    },
    generatedAt: new Date().toISOString()
  };
}

export async function saveTrainingExamples(db, examples, now) {
  const collectedAt = (now || new Date()).toISOString();
  const rows = (Array.isArray(examples) ? examples : []).filter((x) => x && typeof x.uri === "string" && x.uri.startsWith("at://") && typeof x.text === "string" && x.text.trim());
  const statements = rows.map((x) => db.prepare(
    "INSERT INTO training_examples (uri, reply_text, created_at, parent_uri, parent_text, parent_author_handle, root_uri, root_text, root_author_handle, collected_at, source_handle) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) ON CONFLICT(uri) DO NOTHING"
  ).bind(x.uri, x.text, x.createdAt || null, x.parent && x.parent.uri || null, x.parent && x.parent.text || null, x.parent && x.parent.authorHandle || null, x.root && x.root.uri || null, x.root && x.root.text || null, x.root && x.root.authorHandle || null, collectedAt, x.sourceHandle || null));
  if (!statements.length) return { fetched: 0, inserted: 0 };
  const results = await db.batch(statements);
  const inserted = results.reduce((n, r) => n + Number(r && r.meta && r.meta.changes || 0), 0);
  return { fetched: rows.length, inserted: inserted };
}

// Periodic, approval-free collection for cron. URI primary keys make repeat scans idempotent.
export async function syncTrainingExamples(db, handles, limit, now) {
  const training = await fetchTrainingExamplesForHandles(handles, limit || 50);
  if (!training.ok) return { ok: false, error: training.error || "Training feed sync failed.", sourceErrors: training.sourceErrors || [] };
  const saved = await saveTrainingExamples(db, training.examples, now);
  const total = await countTrainingExamples(db);
  return {
    ok: true,
    handles: training.handles || handles,
    fetched: saved.fetched,
    inserted: saved.inserted,
    total,
    sourceErrors: training.sourceErrors || [],
    filteredMissingParents: training.filteredMissingParents || 0
  };
}

export async function getTrainingStyleProfile(db) {
  const { results } = await db.prepare("SELECT reply_text AS text FROM training_examples ORDER BY COALESCE(created_at, collected_at) DESC, uri DESC LIMIT 500").all();
  return buildStyleProfile(results || []);
}

export async function countTrainingExamples(db) {
  const row = await db.prepare("SELECT COUNT(*) AS count FROM training_examples").first();
  return Number(row && row.count || 0);
}


// Remove previously stored examples whose direct parent post is no longer available.
// A failed AppView lookup is treated as an error, never as evidence of deletion.
export async function pruneUnavailableTrainingParents(db, fetchImpl) {
  const { results } = await db.prepare("SELECT uri, parent_uri FROM training_examples").all();
  const rows = results || [];
  const parentUris = [...new Set(rows.map((row) => row.parent_uri).filter((uri) => typeof uri === "string" && uri.startsWith("at://")))];
  const available = new Set();
  for (let i = 0; i < parentUris.length; i += 100) {
    const checked = await fetchPostsByUris(parentUris.slice(i, i + 100), fetchImpl);
    if (!checked.ok) throw new Error("Could not verify stored training parents: " + (checked.error || "lookup failed"));
    for (const post of checked.posts || []) available.add(post.uri);
  }
  const staleUris = rows.filter((row) => !row.parent_uri || !available.has(row.parent_uri)).map((row) => row.uri);
  for (let i = 0; i < staleUris.length; i += 100) {
    const statements = staleUris.slice(i, i + 100).map((uri) => db.prepare("DELETE FROM training_examples WHERE uri = ?").bind(uri));
    if (statements.length) await db.batch(statements);
  }
  return { checked: rows.length, deleted: staleUris.length };
}
