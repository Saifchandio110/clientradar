# Step 3B — Persist examples and build an initial style profile

## Database

Migration `0003_training_examples.sql` adds an append-only table keyed by Bluesky post URI. Re-syncing the same reply does not create a duplicate. Each record stores the reply and public parent/root context.

## Endpoints

- `POST /api/training/sync?limit=50` fetches public replies from the configured training account, stores new examples, then rebuilds the aggregate style profile.
- `GET /api/training/profile` returns the aggregate profile and stored sample count.
- Both endpoints require the existing `x-admin-token` header.

## Profile

The profile is deterministic and descriptive: sample count, average reply/sentence length, and rates for greetings, questions, exclamations, emoji, and common contractions. It does not generate or send replies.

## Safety and rollout

- Public AppView GET requests only; no training-account login.
- No Bluesky writes, outreach, DMs, follows, likes, or publishing.
- No automatic cron sync. Sync is manually triggered by an authenticated admin.
- The migration is committed to the feature branch only. It must be applied to D1 separately before deploying these endpoints.
- Never apply this migration to production without explicit approval.

## Validation

Run `node --test`. The tests use local SQLite and mocked AppView responses.
