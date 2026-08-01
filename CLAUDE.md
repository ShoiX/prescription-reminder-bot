# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project state

The repository is an npm workspaces monorepo (`services/*` + `packages/*`,
root `package.json`). The parse pipeline is implemented end to end:
`bot-gateway` (ingest, confirmation keyboard, `/delete_my_data`) and
`parser-worker` (both SageMaker hops), plus all five shared packages.
`scheduler` and `notifier` are implemented too, so the loop is closed:
confirmed medications produce `doses`, and due doses become Telegram
reminders carrying a button that stops that medication.

The pipeline's own contracts, all defined in shared packages rather than
per service:
- **Event topology** — `packages/shared-messaging/src/topology.js` is the
  single source of truth for exchange, queue, and routing-key names. Four
  exchanges (`prescription.events` topic, plus `retry`/`requeue`/`dead`
  direct), and a three-queue triplet per consumer. Retries are counted
  explicitly by the consumer helper via an `x-retry-count` header, *not*
  from `x-death` — quorum queues make that version-dependent.
- **Event payloads** — `packages/shared-schemas/src/events/`. Both events
  are pointers, not payloads: they name a row and carry no extracted text,
  so medical content never enters RabbitMQ or its dead-letter queues.
- **`prescriptions.status` state machine** —
  `packages/shared-schemas/src/prescription-status.js`. Every transition is
  a conditional update (`WHERE id = $1 AND status = $2`, check the returned
  row); that single primitive is the whole idempotency story for
  at-least-once delivery on both RabbitMQ and SQS. A `null` return means
  "someone already did this", not an error.
- **Correlation** — the prescription id is encoded into the SageMaker
  `InferenceId` (`rx-<id>-ocr` / `rx-<id>-sig`), so a result arriving
  minutes later in a different process needs no lookup table.

- Test runner: Vitest. `npm test` from root runs every service's
  `test/unit/` suite and every package's `test/`;
  `npm run test:integration` uses the separate
  `vitest.integration.config.js` for `test/integration/` (real
  Postgres/RabbitMQ). That has to be a separate config, not an `--include`
  flag: vitest applies `exclude` after `include` regardless of origin, so
  the root config's `test/integration` exclusion would win. No integration
  tests exist yet; the script passes with none.
- DB schema is locked as-is for now — no migration layer. The full schema
  lives in one file, `db/schema/schema.sql`. In `dev.docker-compose.yml`,
  Postgres applies it itself on first boot via `docker-entrypoint-initdb.d`
  (the directory is mounted in, and the image runs any `*.sql` it finds
  there the first time it initializes an empty data directory — never
  again after that). If the schema ever needs to change, edit
  `db/schema/schema.sql` directly and `docker compose down -v` to
  reinitialize — that's a deliberate decision, not a routine migration.
- `dev.docker-compose.yml` orchestrates Postgres (self-initializing from
  `db/schema/schema.sql`), RabbitMQ, and all 4 services for local dev.
- `infra/sagemaker/` defines **two independent** SageMaker Async endpoints,
  one per model (`deploy_endpoint.py --model paddleocr-vl` /
  `--model medgemma`, boto3), each a standalone single-container endpoint
  with its own ECR image, SNS topics, and autoscaling. This is the third
  design tried, after two others hit real, confirmed failures: a
  two-container Serial pipeline behind one Async endpoint (rejected
  outright — SageMaker's Async Inference endpoints reject multi-container
  models, confirmed via a real deploy attempt), and both models merged into
  one container/process (deployed and passed health checks, but failed on
  the first real request — `paddlepaddle-gpu`'s internal worker-forking
  inherits a broken CUDA context when `torch`/MedGemma already initialized
  one in the same process, `CUDNN_STATUS_NOT_INITIALIZED`). Two independent
  endpoints sidesteps both problems, at the accepted cost of two
  independent cold starts per request instead of one. See
  `infra/sagemaker/README.md` for the full writeup before proposing another
  redesign here. Both endpoints are confirmed working. AWS resources
  outside SageMaker — the SQS results queue, its access policy, the SNS
  subscriptions, parser-worker's IAM policy, and the S3 lifecycle rules —
  are documented in `infra/aws/README.md`; `deploy_endpoint.py` creates
  none of them.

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
                                                  invokes SageMaker Async endpoint (paddleocr-vl)
                                                  awaits SNS, then invokes SageMaker Async
                                                  endpoint (medgemma) with that result
                                                                            │
                 bot-gateway <--[prescription.parsed]-- RabbitMQ <---------┘
                 (shows confirmation keyboard to user)

scheduler (ticker) --[reminder.due]--> notifier --> Telegram
```

- **bot-gateway** — Telegram webhook receiver. Strips EXIF, stores the image
  in S3, publishes an event. Never talks to a model directly.
- **parser-worker** — server-side-copies the image into the SageMaker async
  bucket (the model execution role cannot read the image bucket, and
  widening it would give both containers access to every user's photos),
  invokes `paddleocr-vl`, then feeds that hop's own output S3 URI straight
  through as `medgemma`'s input — the two content types line up, so the
  extracted text never passes through this process. Results arrive via all
  four SNS topics fanning into one SQS queue, drained on a 5-minute ticker
  that also fails prescriptions whose result never came back.
- **Two SageMaker Async endpoints**, one per model — `paddleocr-vl` (photo →
  raw sig text) and `medgemma` (text → structured `Schedule` JSON, or a
  `no_sig_found`/`unreadable` status). Each scale-to-zero (`MinCapacity: 0`)
  independently; two cold starts per request (~1–3 min each) is an accepted
  tradeoff, not a latency target. This is deliberately two endpoints, not
  one — see `infra/sagemaker/README.md` for the two other designs that were
  tried and hit real, confirmed failures before landing here.
- **scheduler** — every 15 minutes, materializes the next 7 days of doses
  from active medications and claims the ones now due. All calendar and
  timezone arithmetic happens in SQL (`AT TIME ZONE`), so the service never
  builds a `Date` from stored data; the only JavaScript is
  `dailyTimesFor()`, which turns a schedule into times of day. A dose more
  than 2 hours overdue is never sent — a catch-up burst after an outage
  would hand the user doses meant to be spaced hours apart.
- **notifier** — consumes `reminder.due` and sends the message. Send-only:
  bot-gateway owns every inbound update, including the taps on the stop
  button this service attaches.

Key design decisions to preserve when extending this system:
- No deterministic pre-parser/regex fallback for sig structuring — every
  prescription goes through MedGemma by design, not a lookup-table layer.
- MedGemma 4B was chosen over 27B deliberately (sig structuring is shallow
  extraction, not multi-step reasoning; 27B's quantization for common GPU
  instances has unevaluated quality loss) — don't "upgrade" this without
  reopening that tradeoff.

## Repository layout

```
prescription_bot/
├── package.json              # workspaces: ["services/*", "packages/*"]
├── vitest.config.js          # root test config, scans all services/packages
├── dev.docker-compose.yml    # postgres (self-initializing), rabbitmq, + all 4 services
├── db/schema/                # schema.sql — the whole DB schema, locked as-is
├── infra/sagemaker/          # PaddleOCR-VL + MedGemma: 2 independent SageMaker Async endpoints, deploy script + container defs
├── infra/aws/               # SQS results queue, queue policy, SNS subscriptions, parser-worker IAM, S3 lifecycle
├── services/
│   ├── bot-gateway/          # implemented — ingest, confirmation, stop button
│   ├── parser-worker/        # implemented — chains both SageMaker hops
│   ├── scheduler/            # implemented — materializes doses, claims due ones
│   └── notifier/             # implemented — sends the reminder + stop button
└── packages/
    ├── shared-config/        # implemented — env loading
    ├── shared-logger/        # implemented — structured logger + redaction allowlist
    ├── shared-schemas/       # implemented — Schedule, model-output, event + status schemas
    ├── shared-db/            # implemented — pg pool, withTransaction, base repository
    └── shared-messaging/     # implemented — topology, connection, publisher, consumer
```

Every service follows the same internal layering; each layer only depends
on the one below it:

```
src/index.js          composition root: load env, build dependencies, start
  → transport/adapters   http/, telegram/, messaging/, sagemaker/ — framework code
    → use-cases/         business logic, framework-agnostic
      → repositories/    DB access, always scoped by user_id
```

`services/bot-gateway/src` is the working example of this layering
(`app.js` assembles Express + routes, `http/webhook.route.js` is the
transport adapter, `telegram/bot.js` wraps the Telegram SDK). When
implementing `parser-worker`/`scheduler`/`notifier`, follow the same shape
— each `src/index.js` TODO comment says which layers it needs (e.g.
`sagemaker/` instead of `http/` for parser-worker's external boundary).

Tests live in a service-local `test/unit/` (mocks everything, runs on every
`npm test`) and `test/integration/` (real Postgres/RabbitMQ, run separately
via `npm run test:integration`) — not colocated `*.test.js` — so the fast
and slow suites stay trivially separable.

## Schedule JSON shape

Stored as `jsonb` on `medications.schedule`. Discriminated union by `kind`:
`fixed_times` (explicit local wall-clock times), `every_x_hours` (interval +
anchor), `as_needed` (PRN, produces no reminders — logged, not nagged). See
`README.md` for the full shape and `duration`/`dose`/`food` fields.

**Critical invariant**: times are stored as local wall-clock strings and
resolved to UTC only at dose-materialization time. Never persist
pre-resolved UTC in the schedule itself — that breaks under DST and travel.

The structuring model's output envelope is one of:
`{"status":"ok","medications":[{"medicine":...,"schedule":{...}},...]}`,
`{"status":"no_sig_found","reason":...}`, `{"status":"unreadable","reason":...}`.
`medications` is an array — one prescription commonly lists more than one
drug (the `medications` DB table already models this via `prescription_id`
being a one-to-many FK); a medication the model can't read confidently is
left out of the array rather than guessed. Both non-`ok` statuses must
surface the same UX: prompt the user to retake/crop the photo. Never guess
a schedule when the model isn't confident.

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
