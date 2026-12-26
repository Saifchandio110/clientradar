# Step 3A — Read-only training data collection

## Scope

This milestone collects public examples from the configured training account so later work can build a style profile. The default account is `tywlx.bsky.social`; `TRAINING_BSKY_HANDLE` can override it.

## What it collects

- Public replies authored by the training account.
- The training account's reply text and creation timestamp.
- Public parent and root post text, author handle/display name, and creation timestamp.
- Duplicate parent/root URIs are fetched once, in API-sized batches.

## Endpoint

Authenticated admin request:

```http
GET /api/training/examples?limit=20
x-admin-token: <ADMIN_TOKEN>
```

The limit is clamped to 1–50. The response includes `handle`, `count`, `examples`, `contextError`, and `readOnly: true`.

## Safety boundaries

- Training data is read through the public Bluesky AppView API.
- No training-account login or app password is used.
- No Bluesky posts, replies, likes, follows, DMs, or other writes are made.
- The endpoint is protected by the existing admin token.
- This milestone does not persist training examples or generate a style profile yet.
- The separate outreach account integration remains unchanged.

## Validation

Run `node --test` from the repository root. Tests use mocked public API responses; they do not prove live AppView availability or data completeness.
