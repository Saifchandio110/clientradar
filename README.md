# ClientRadar

Read-only Bluesky scanner that finds people looking to hire artists and designers.
Never posts, replies, DMs, follows or likes.

## Secrets (never commit)
Set in the Cloudflare dashboard only:
- BSKY_IDENTIFIER and BSKY_APP_PASSWORD
- VAPID_PRIVATE_KEY
- ADMIN_TOKEN


## Training sources

ClientRadar reads public replies from these two read-only style-training accounts by default:
- `artspaper.bsky.social`
- `twylx.bsky.social`

To override them in Cloudflare, set `TRAINING_BSKY_HANDLES` to a comma-separated list of Bluesky handles. Training replies and their public parent/root context are stored together; each example records its source handle. The combined style profile is built from both accounts. No training account is logged into and ClientRadar never posts from either account.
