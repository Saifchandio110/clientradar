// GET /api/capabilities: read-only check of what Bluesky lets each account do. Posts nothing.
import { DEFAULT_TRAINING_HANDLES, fetchTrainingExamplesForHandles, fetchPostByUri, checkOutreachAccess } from "./integrations/bluesky.js";

function getTrainingHandles(env) {
  const configured = String(env.TRAINING_BSKY_HANDLES || "").split(",").map((h) => h.trim().replace(/^@/, "").toLowerCase()).filter(Boolean);
  return [...new Set(configured.length ? configured : DEFAULT_TRAINING_HANDLES)];
}

export async function checkCapabilities(env, fetchImpl) {
  const f = fetchImpl || fetch;
  const handles = getTrainingHandles(env);
  const training = { handles: handles, canReadReplies: false, repliesSeen: 0, canReadOriginalPost: false, error: null };
  const t = await fetchTrainingExamplesForHandles(handles, 10, f);
  if (!t.ok) training.error = t.error;
  else {
    training.canReadReplies = true;
    training.repliesSeen = t.examples.length;
    const withParent = t.examples.find((r) => r.parent && r.parent.uri);
    if (withParent) {
      const p = await fetchPostByUri(withParent.parent.uri, f);
      training.canReadOriginalPost = !!(p.ok && p.found);
    }
    if (t.sourceErrors && t.sourceErrors.length) training.sourceErrors = t.sourceErrors;
  }
  const outreach = await checkOutreachAccess(env, handles, f);
  const separation = {
    // Only booleans are reported, never the secrets themselves.
    outreachPasswordDiffersFromSearchPassword: !!env.OUTREACH_BSKY_APP_PASSWORD && env.OUTREACH_BSKY_APP_PASSWORD !== env.BSKY_APP_PASSWORD
  };
  return { publishingEnabled: false, training: training, outreach: outreach, separation: separation };
}
