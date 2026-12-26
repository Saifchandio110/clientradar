const PROFILE_KEY = "training_style_profile";

function words(text) {
  return String(text || "").trim().split(/\\s+/).filter(Boolean);
}

function sentenceCount(text) {
  const matches = String(text || "").match(/[.!?]+(?:\\s|$)/g);
  return Math.max(1, matches ? matches.length : 1);
}

export function buildStyleProfile(examples) {
  const rows = (Array.isArray(examples) ? examples : []).filter((x) => x && typeof x.text === "string" && x.text.trim());
  const texts = rows.map((x) => x.text.trim());
  const totalWords = texts.reduce((n, t) => n + words(t).length, 0);
  const totalSentences = texts.reduce((n, t) => n + sentenceCount(t), 0);
  const rate = (re) => rows.length ? Number((texts.filter((t) => re.test(t)).length / rows.length).toFixed(2)) : 0;
  const emojiCount = texts.reduce((n, t) => n + (t.match(/[\\u{1F300}-\\u{1FAFF}]/gu) || []).length, 0);
  const totalChars = texts.reduce((n, t) => n + t.length, 0);
  const languageHints = {
    english: rate(/\\b(the|and|you|your|that|with|for)\\b/i),
    casualContractions: rate(/\\b(?:i'm|you're|it's|that's|don't|can't|i'll|we're)\\b/i),
    greeting: rate(/^(?:hey|hi|hello|yo|howdy)\\b/i),
    question: rate(/\\?/),
    exclamation: rate(/!/),
    emoji: rows.length ? Number((emojiCount / rows.length).toFixed(2)) : 0
  };
  return {
    version: 1,
    sampleCount: rows.length,
    avgWordsPerReply: rows.length ? Number((totalWords / rows.length).toFixed(1)) : 0,
    avgWordsPerSentence: Number((totalWords / totalSentences).toFixed(1)),
    avgCharactersPerReply: rows.length ? Number((totalChars / rows.length).toFixed(1)) : 0,
    signals: languageHints,
    generatedAt: new Date().toISOString()
  };
}

export async function saveTrainingExamples(db, examples, now) {
  const collectedAt = (now || new Date()).toISOString();
  const rows = (Array.isArray(examples) ? examples : []).filter((x) => x && typeof x.uri === "string" && x.uri.startsWith("at://") && typeof x.text === "string" && x.text.trim());
  const statements = rows.map((x) => db.prepare(
    "INSERT INTO training_examples (uri, reply_text, created_at, parent_uri, parent_text, parent_author_handle, root_uri, root_text, root_author_handle, collected_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT(uri) DO NOTHING"
  ).bind(x.uri, x.text, x.createdAt || null, x.parent && x.parent.uri || null, x.parent && x.parent.text || null, x.parent && x.parent.authorHandle || null, x.root && x.root.uri || null, x.root && x.root.text || null, x.root && x.root.authorHandle || null, collectedAt));
  if (!statements.length) return { fetched: 0, inserted: 0 };
  const results = await db.batch(statements);
  const inserted = results.reduce((n, r) => n + Number(r && r.meta && r.meta.changes || 0), 0);
  return { fetched: rows.length, inserted: inserted };
}

export async function getTrainingStyleProfile(db) {
  const { results } = await db.prepare("SELECT reply_text AS text FROM training_examples ORDER BY COALESCE(created_at, collected_at) DESC, uri DESC LIMIT 500").all();
  return buildStyleProfile(results || []);
}

export async function countTrainingExamples(db) {
  const row = await db.prepare("SELECT COUNT(*) AS count FROM training_examples").first();
  return Number(row && row.count || 0);
}
