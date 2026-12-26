# Discovery Engine, Step 1: scanner bug fixes + characterization tests

Scope: audit bugs B1, B2, B3, B4, B5, B6, B7, B8 in `src/scan.js` (B3 and B7 added after review). No database migration. No change to `index.js`, `scoring.js`,
`push.js`, `public/*`, secrets, or production configuration. Scoring behavior is frozen by tests, not changed.

| Bug | Before | After |
|---|---|---|
| B1 | any HTTP 400 = "auth failure": cached login deleted, rest of scan aborted | only 401, or 400 named ExpiredToken/InvalidToken/AuthenticationRequired/AuthMissing, is auth. Other 400s skip that phrase only; login kept |
| B2 | phrase clock advanced when page 1 worked, even if page 2 failed | clock advances only if every page of that phrase worked |
| B4 | "last page" judged on the filtered post count | judged on the raw count the server sent (short page or no cursor still ends the phrase) |
| B5 | `limit=25` | `limit=100` (Bluesky maximum) |
| B6 | keyword wrapped in quotes unescaped | `"` and `\` removed from the keyword; empty result is reported and skipped |
| B8 | no timeout, no retry, `Retry-After` ignored | 10 s timeout on every Bluesky call; one retry for timeout/network/any 5xx (500-599) (max 3 retries per scan); 4xx other than 429 is never retried; `Retry-After` <= 5 s waited once per scan; otherwise stored as `search_backoff_until` (30 s to 15 min, default 60 s) and later scans skip quietly until then |

New settings keys (created on first use, harmless to leave): `search_backoff_until`, `phrase_backfill`, `backfill_turn`.

## Rollback
Revert the merge commit or redeploy the previous version. No data to restore. `search_backoff_until` can be deleted:
`DELETE FROM settings WHERE key = 'search_backoff_until';`

## Login retry policy (decision)
Searches are retried once on transient errors; the login request is **not**. Bluesky limits `createSession` to 30 per 5 minutes and
300 per day per account (docs.bsky.app rate limits), and the outreach account `@fabianadraws` is the same account, so a retry would spend
scarce login budget for little gain: the next scan runs one minute later and a successful login is cached for about 2 hours. A failed
login ends the scan with a clear error and leaves no stuck state (tests: login 5xx, login network error, recovery on next scan).

## B3: results beyond two full pages (decision, redesigned after review)
Problem: a phrase can return more than 2 x 100 new posts since its last clock. The scanner read the newest 200, advanced the clock,
and the older posts were never read.

### Why no timestamp rule is used for the boundary
An earlier version computed "where the unread posts start" from the timestamps of the posts read, then asked for results older than that
(`until`). Review asked whether `Math.min` or `Math.max` of the candidate timestamps is the conservative choice. Analysis (simulated):
- `until` is an exclusive UPPER bound, so the safe direction is larger. `Math.min` is wrong: in the reviewer's own example (oldest
  indexedAt 10:00, oldest createdAt 10:30 on different posts) it ends the window at 10:00, so an unread post at createdAt 10:20 falls
  outside it on a server that filters on createdAt. It loses posts in about 3 of 4 random simulated pages for every key except sortAt.
- `Math.max` of the three minima is safe for sortAt, indexedAt and createdAt, but not for a server that filters on the LATER of the two.
  A bound that is safe for all four (`min over posts of max(createdAt, indexedAt)`) exists, but it cannot move backwards when the
  skew between createdAt and indexedAt is larger than the time one page covers (e.g. 5 posts a minute, 30-60 minutes of skew), so the
  window would never shrink. The max-of-three version silently lost posts in that case (simulated, no error).
So no rule based on post timestamps is both safe and guaranteed to make progress. The scanner no longer uses one.
(`test/boundary-analysis.test.js` records this analysis; it is simulated arithmetic, not live behaviour.)

### What it does instead: cut the unread TIME WINDOW, never guess
1. If both pages were full and a cursor was left, the unread part is recorded as time windows `[from, to)` for that phrase in the
   `phrase_backfill` setting: `{ "<phrase>": [[fromISO, toISO], ...] }`. The window is from the phrase's clock start to the newest
   timestamp seen. Only the part that no existing pending window of that phrase already covers is added.
2. The phrase's clock may advance only if that was recorded. If the list is full (500 windows), the clock does NOT advance and an
   error is recorded, so nothing is skipped silently.
3. Each later scan reads pending windows with Bluesky's `since`/`until`, within a budget of 2 pages per scan, alternating between
   "newest windows first" and "oldest windows first" (a persisted turn counter, `backfill_turn`) so neither fresh nor old windows starve.
   A window that returns everything (not full) is finished and removed. A window that is still too full is cut in two, in time, and both
   halves are queued. The cut point is a guess made from the posts read, but is only used if it lies in the middle half of the window,
   and every cut makes both halves at least 15% narrower, so it must end. Halves overlap by 1 second, so a post on the seam is read twice
   (and saved once). Correctness never depends on the guess, on createdAt, indexedAt or sortAt.
4. Windows change only when the whole scan was complete (nothing left over by the 30-post save cap), so posts found by a window cannot be
   dropped. A failed or partial read, a rate limit, or a login problem leaves every window exactly as it was.
5. A window narrower than 10 seconds that is still too full (more than 100 posts from one phrase in 10 seconds) cannot be cut further: it is
   skipped WITH a visible error. This is a known limit. If the pending list would exceed 500 windows (for example a server that ignores
   since/until), the window is skipped with a visible error rather than growing the list without bound.
6. Housekeeping: windows for removed keywords or older than 7 days are dropped; near-duplicate windows queued by consecutive scans are merged
   into their union; a new window never re-queues time that is already pending. Every positive-width uncovered remainder is retained,
   including sub-2-second gaps between independent windows; dropping a small time sliver could still lose posts.

Proof sketch (for the same-key assumption below). Let W be the set of windows plus the already-read results. A read window that is not full
returned every post it contains (the server filters on its own key, whatever it is). A full window is replaced by two windows whose union
(with seam overlap) is the original. So the union of "finished windows + pending windows" always contains the original unread range, and a
post leaves that range only by being read. Windows get strictly narrower, so the process ends. No step uses a post's own timestamps.
Assumptions (UNVERIFIED against the live service): (a) results are sorted newest-first by the same key that since/until filter on (the
lexicon documents sortAt for the filters; the sort key is not stated); (b) a page shorter than the limit, or without a cursor, is the last page
(Bluesky warns that cursors "may not necessarily allow scrolling through entire result set"); (c) `since` inclusive, `until` exclusive as
documented (seam overlap makes either harmless).

Request budget per scan: up to 8 phrases x 2 pages + 2 backfill pages = 18 searches (plus at most 3 retries and 1 short rate-limit wait),
plus 1 login and up to 6 notifications: about 29 outside requests, under the Free plan limit of 50.

Test coverage: `test/scan-timestamps.test.js` runs 8 adversarial timestamp scenarios plus 12 random fuzz seeds against a SIMULATED Bluesky under four
server behaviours (filter/sort on sortAt, indexedAt, createdAt, and the later of the two) and checks that the saved set equals the set of leads,
with no duplicates, no error, and a bounded number of requests per scan. Against the same cases the previous max-of-three code fails 14 of 45 and
the reviewer's `Math.min` variant fails 28 of 45.
Known limitation that no boundary logic can fix: a post whose own createdAt is backdated to before a phrase's window start falls outside the first
window by design (the server filters on its own timestamp).
Known artefact: in a simulation where more than 200 posts sit permanently at or after "now" on the server's timestamp (future-dated), the newest search
is always full, so a window over that region stays queued; the test asserts nothing OLD is left pending.

## B7: rotation after an early stop (decision)
The rotation used to advance by 8 even when the scan stopped early because of a login problem or rate limit. This was not a
deliberate design (nothing in the code or comments says so). Phrases that were not reached were delayed by a full rotation, not lost:
their clocks do not advance, so their next search covers the whole gap (test: "delayed, not skipped"). Fixed anyway: the rotation
now advances by the number of phrases actually finished. A phrase that failed for its own reasons (bad query) counts as finished;
a phrase where the scan was stopped does not, so it is searched first next time. A scan that finishes all its phrases behaves
exactly as before, including for keyword lists shorter than 8.

### B7: failures that do not stop the scan (decision, intentional)
A phrase that fails for its own reasons (bad query, HTTP 5xx after its retry, network error, timeout, unreadable response) still counts
as finished for rotation. Reason: if it did not, one phrase that fails every time would pin the rotation to itself, and every phrase
behind it would starve. What protects the data: a failed phrase never advances its clock (only fully successful phrases do), so its next
turn, one rotation later, searches from its OLD clock and covers the whole outage window (B3 machinery handles large gaps). The cost is delay,
not loss: about n/8 scans (4 minutes for 27 phrases; roughly 2 hours for 1,000). Each failure is recorded in the scan's errors every time.
If every phrase fails, nothing is written at all. Alternative if you prefer faster retry of transient failures: keep a small "owed retry"
list that is searched first next scan; not built, to keep this step small.
Tests: bad query, HTTP 500, HTTP 520, network error, timeout and unreadable response each check rotation, the untouched clock, a visible
error, and that the post made during the outage is found on the phrase's next turn.
