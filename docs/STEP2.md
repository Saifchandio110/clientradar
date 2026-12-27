# Step 2 — Scoring Engine

## Scope

Step 2 improves lead scoring on the isolated `step2-scoring` branch. It does not change the production branch, deploy the Worker, or enable autonomous outreach.

## Changes

- Adds default discovery phrases for web developers, app developers, software developers, website builds, and UI/UX designers.
- Adds buyer-intent scoring for specific website and software projects, including commercial terms.
- Adds categories for Web development, App and software development, and UI/UX design.
- Adds those tech categories to the feed filter so users can actually filter by every category the scorer emits.
- Reduces false positives for product searches (for example, designer clothing), music-artist searches, sarcastic requests, vague requests, resolved requests, educational posts, seller promotion, and tentative future collaborations.
- Updates characterization expectations for previously identified false positives and missed tech buyers.
- Adds regression tests against the 33 user-supplied examples. A small number of explicit source excerpts were sanitized; fixture labels are intended commercial-intent classes, not verified payment or purchase outcomes.

## Validation limits

The 33 examples are a small sample and include manually assigned labels. Passing these tests would show agreement with this sample, not prove production accuracy. The scanner's live Bluesky search coverage and real-world precision/recall still need separate validation.

## Local test

Run from the repository root:

```powershell
node --test
```
