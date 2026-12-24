// GET /api/capabilities: read-only check of what Bluesky lets each account do. Posts nothing.
import { DEFAULT_TRAINING_HANDLE, fetchTrainingReplies, fetchPostByUri, checkOutreachAccess } from "./integrations/bluesky.js";

export async function checkCapabilities(env, fetchImpl) {
  const f = fetchImpl || fetch;
  const handle = String(env.TRAINING_BSKY_HANDLE || DEFAULT_TRAINING_HANDLE).toLowerCase();
  const training = { handle: handle, canReadReplies: false, repliesSeen: 0, canReadOriginalPost: false, error: null };
  const t = await fetchTrainingReplies(handle, 10, f);
  if (!t.ok) training.error = t.error;
  else {
    training.canReadReplies = true;
    training.repliesSeen = t.replies.length;
    const withParent = t.replies.find((r) => r.parentUri);
    if (withParent) {
      const p = await fetchPostByUri(withParent.parentUri, f);
      training.canReadOriginalPost = !!(p.ok && p.found);
    }
  }
  const outreach = await checkOutreachAccess(env, handle, f);
  const separation = {
    // Only booleans are reported, never the secrets themselves.
    outreachPasswordDiffersFromSearchPassword: !!env.OUTREACH_BSKY_APP_PASSWORD && env.OUTREACH_BSKY_APP_PASSWORD !== env.BSKY_APP_PASSWORD
  };
  return { publishingEnabled: false, training: training, outreach: outreach, separation: separation };
}
