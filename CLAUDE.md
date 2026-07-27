# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project state

This repository is at the scaffolding stage. `backend/package.json` has no
dependencies and no real scripts yet (`npm test` is a placeholder that exits
1). `backend/Dockerfile` and `dev.docker-compose.yml` exist but are currently
empty. There is no source code, no test suite, and no lint/build tooling
configured yet — do not assume any of these exist without checking first.
Once real tooling is added (package manager, linter, test runner), this file
should be updated with the actual commands.

## What this project is

A Telegram bot that reads photos of prescriptions (handwritten or printed),
extracts medication/instructions/dosing schedule using self-hosted
vision/language models, and reminds the user when to take each dose. It's a
portfolio project demonstrating decoupled service architecture, self-hosted
model deployment with cost-aware infra, and security-conscious handling of
health-adjacent data — not a medical device, and not intended for real
clinical use.

## Architecture

Event-driven services connected via RabbitMQ (full detail in `README.md`):

```
Telegram photo → bot-gateway --[prescription.uploaded]--> RabbitMQ --> parser-worker
                                                                            │
                                                     invokes SageMaker Async endpoint
                                                  (PaddleOCR-VL + MedGemma, one container)
                                                                            │
                 bot-gateway <--[prescription.parsed]-- RabbitMQ <---------┘
                 (shows confirmation keyboard to user)

scheduler (ticker) --[reminder.due]--> notifier --> Telegram
```

- **bot-gateway** — Telegram webhook receiver. Strips EXIF, stores the image
  in S3, publishes an event. Never talks to a model directly.
- **parser-worker** — uploads the image to S3, invokes the SageMaker Async
  endpoint, and awaits the result via the SNS success/failure topic.
- **SageMaker Async endpoint** — single container running two models per
  request: PaddleOCR-VL (photo → raw sig text) then MedGemma 4B (text →
  structured `Schedule` JSON, or a `no_sig_found`/`unreadable` status).
  Scale-to-zero (`MinCapacity: 0`); cold start (~1–3 min) is an accepted
  tradeoff, not a latency target. One endpoint hosts both models to avoid
  paying for two independent cold starts.
- **scheduler** — materializes upcoming doses from confirmed medications and
  claims due ones on a ticker (every 15 minutes).
- **notifier** — sends the reminder message at the scheduled time.

Key design decisions to preserve when extending this system:
- No deterministic pre-parser/regex fallback for sig structuring — every
  prescription goes through MedGemma by design, not a lookup-table layer.
- MedGemma 4B was chosen over 27B deliberately (sig structuring is shallow
  extraction, not multi-step reasoning; 27B's quantization for common GPU
  instances has unevaluated quality loss) — don't "upgrade" this without
  reopening that tradeoff.

## Schedule JSON shape

Stored as `jsonb` on `medications.schedule`. Discriminated union by `kind`:
`fixed_times` (explicit local wall-clock times), `every_x_hours` (interval +
anchor), `as_needed` (PRN, produces no reminders — logged, not nagged). See
`README.md` for the full shape and `duration`/`dose`/`food` fields.

**Critical invariant**: times are stored as local wall-clock strings and
resolved to UTC only at dose-materialization time. Never persist
pre-resolved UTC in the schedule itself — that breaks under DST and travel.

The structuring model's output envelope is one of:
`{"status":"ok","schedule":{...}}`, `{"status":"no_sig_found","reason":...}`,
`{"status":"unreadable","reason":...}`. Both non-`ok` statuses must surface
the same UX: prompt the user to retake/crop the photo. Never guess a
schedule when the model isn't confident.

## Database schema

```sql
users            (id, telegram_id, timezone, created_at)
prescriptions    (id, user_id, image_key, status, raw_extraction jsonb, created_at)
medications      (id, user_id, prescription_id, medicine, sig, schedule jsonb,
                   starts_on, ends_on, active, created_at)
doses            (id, medication_id, scheduled_at, status, sent_at,
                   unique(medication_id, scheduled_at))
```

`doses.scheduled_at` is a resolved UTC instant. The unique constraint on
`(medication_id, scheduled_at)` is what makes dose materialization
idempotent — the scheduler must remain safe to run twice / crash mid-run,
so don't remove or work around that constraint.

## Human-in-the-loop (non-negotiable)

No model output is ever persisted as an active medication without explicit
user confirmation via the Telegram inline keyboard, regardless of the
model's reported confidence. Any new write path for medications/schedules
must go through the confirmation step — there is no "trusted" model output.

## Security requirements

These are hard requirements from `README.md`, not suggestions:
- **Callback data is never trusted for authorization.** Every Telegram
  callback query must be re-scoped server-side (e.g.
  `WHERE id = $1 AND user_id = $2`) at the repository layer — never a bare
  `findById`.
- **Model output is untrusted data** — validate against a strict schema
  before use; never interpolate it into SQL or shell commands.
- **Images**: EXIF stripped on ingest, encrypted at rest, deleted on
  confirmation or after a TTL. A `/delete_my_data` command must be
  supported.
- **Logging**: structured, with a redaction allowlist — extracted text,
  image bytes, and raw model output must never be logged.
- **Webhook**: every request verified against
  `X-Telegram-Bot-Api-Secret-Token`.
- **Uploads**: MIME allowlist, max file size, per-user rate limit enforced.
