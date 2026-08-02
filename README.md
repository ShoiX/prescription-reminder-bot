# Prescription Telegram Bot

A Telegram bot that reads photos of prescriptions (handwritten or printed),
extracts the medication, instructions, and dosing schedule using self-hosted
vision/language models, and reminds the user when it's time to take each dose.

**Try it:** [@jerryco_med_bot](https://t.me/jerryco_med_bot) on Telegram.

> **Not a medical device.** This is a personal-use demonstration project.
> Telegram is not a HIPAA/DPA-compliant transport, and no output from this
> system should be trusted without the user's own review — see
> [Human-in-the-loop](#human-in-the-loop) below.

---

## Screenshots

| Upload a prescription | Confirm the parsed meds | Reminder in action |
|---|---|---|
| ![Uploading a photo of a prescription](assets/1_med_upload.JPEG) | ![Confirming the extracted medications](assets/2_med_confirm.JPEG) | ![A dose reminder with a stop button](assets/3_med_remind.JPEG) |

---

## How it works

```
Telegram photo
      │
      ▼
bot-gateway ──[prescription.uploaded]──► RabbitMQ ──► parser-worker
      ▲                                                    │
      │                              invokes SageMaker Async endpoint (paddleocr-vl)
      │                              awaits SNS, then invokes SageMaker Async
      │                              endpoint (medgemma) with that result
      │                                                    │
      └──[prescription.parsed]◄── RabbitMQ ◄────────────────┘
      (confirmation keyboard shown to user)

scheduler (ticker) ──[reminder.due]──► notifier ──► Telegram
```

1. **bot-gateway** receives the photo via Telegram webhook, strips EXIF,
   stores it in S3, and publishes an event. It never talks to a model.
2. **parser-worker** uploads the image to S3, then chains two independent
   SageMaker Async endpoints, waiting for each one's result via its own SNS
   success/failure topic before invoking the next:
   - **PaddleOCR-VL** reads the photo and extracts raw sig text.
   - **MedGemma** structures that text into the `Schedule` JSON shape
     described below — or returns a `no_sig_found` / `unreadable` status
     if the image doesn't contain a parseable prescription.
3. The bot shows the user a confirmation keyboard. **Nothing is saved as
   active until the user confirms.**
4. **scheduler** materializes upcoming doses from confirmed medications and
   claims due ones every 15 minutes.
5. **notifier** sends the reminder message at the scheduled time.

---

## Stack

| Concern | Choice |
|---|---|
| Runtime | Node.js |
| Message bus | RabbitMQ (quorum queues, DLX + TTL retries) |
| Database | PostgreSQL |
| Model hosting | AWS SageMaker Async Inference (scale-to-zero), two independent single-container endpoints |
| Vision model | PaddleOCR-VL — reads the prescription photo |
| Structuring model | MedGemma 4B — text → structured schedule |
| Object storage | S3 (prescription images, Async I/O payloads) |

### Why these choices

- **SageMaker Async, scale-to-zero, two independent endpoints (one per
  model)** — GPU hosting only bills while an instance is running;
  `MinCapacity: 0` via Application Auto Scaling drops each endpoint to zero
  independently. This is the third design tried: a shared two-container
  endpoint was rejected outright by SageMaker (Async Inference doesn't
  support multi-container models), and merging both models into one
  container/process deployed but broke on the first real request (a real
  CUDA conflict between the two models' GPU libraries sharing one
  process). Two independent endpoints sidesteps both, at the accepted cost
  of two cold starts per request (roughly 1–3 minutes each) instead of one
  — not a production latency target for this project either way. See
  `infra/sagemaker/README.md` for the full writeup.
- **MedGemma 4B, not 27B** — sig structuring is shallow pattern extraction,
  not multi-step clinical reasoning. 4B is cheaper to host, faster to cold
  start, and the 27B variant's own docs note unevaluated quality loss under
  the quantization required to fit common GPU instances.
- **No deterministic pre-parser** — sig structuring is routed through
  MedGemma for every prescription, by design choice, rather than a
  regex/lookup-table fallback layer.

---

## Schedule JSON

Stored as `jsonb` on the `medications` table. A small discriminated union
covering the common outpatient dosing patterns:

```jsonc
{
  "v": 1,
  "kind": "fixed_times",          // fixed_times | every_x_hours | as_needed
  "times": ["08:00", "20:00"],    // kind=fixed_times, LOCAL wall-clock
  "interval_hours": 8,            // kind=every_x_hours
  "anchor": "08:00",              // kind=every_x_hours, first dose of the day
  "duration": { "kind": "days", "value": 7 },   // | {"kind":"doses","value":21}
                                                 // | {"kind":"ongoing"}
  "dose": { "amount": 1, "unit": "tablet" },
  "food": "after_meal"            // before_meal | after_meal | with_food | null
}
```

**Rules:**
- Times are stored as local wall-clock strings, resolved to UTC instants
  only at dose-materialization time — never store pre-resolved UTC in the
  schedule itself, or DST/travel breaks it.
- `as_needed` produces no reminders — PRN medications are logged, not nagged.

### Model output envelope

The structuring model returns one of three shapes:

```jsonc
{ "status": "ok", "medications": [{ "medicine": "...", "schedule": { ... } }, ...] }
{ "status": "no_sig_found", "reason": "..." }
{ "status": "unreadable", "reason": "..." }
```

`medications` is an array — one prescription photo commonly lists more than
one drug, each with its own name and schedule. A medication that can't be
read confidently is left out of the array rather than guessed.

Both non-`ok` statuses surface the same UX to the user: a prompt to retake
or crop the photo. Nothing is guessed when the model isn't confident.

---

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
`(medication_id, scheduled_at)` makes dose materialization idempotent —
safe to run twice, safe to crash mid-run.

---

## Human-in-the-loop

No model output is ever persisted as an active medication without explicit
user confirmation via the Telegram inline keyboard. This applies regardless
of the model's reported confidence. The system is a drafting assistant for
medication schedules, not an autonomous one.

---

## Security notes

- **Callback data is never trusted for authorization.** Every Telegram
  callback query is re-scoped server-side (`WHERE id = $1 AND user_id = $2`)
  at the repository layer — never exposed as a bare `findById`.
- **Model output is treated as untrusted data**, validated against a strict
  schema before use, never interpolated into SQL or shell commands.
- **Images**: EXIF stripped on ingest, encrypted at rest, deleted on
  confirmation or after a TTL. A `/delete_my_data` command is supported.
- **Logging**: structured, with a redaction allowlist — extracted text,
  image bytes, and raw model output are never logged.
- **Webhook**: verified against `X-Telegram-Bot-Api-Secret-Token` on every
  request.
- **Uploads**: MIME allowlist, max file size, per-user rate limit.

---


## Getting started

npm workspaces monorepo — `services/*` (the 4 services) and `packages/*`
(shared code) are the workspaces, declared in the root `package.json`:

```
prescription_bot/
├── package.json              # workspaces: ["services/*", "packages/*"]
├── dev.docker-compose.yml    # postgres (self-initializing), rabbitmq, + all 4 services
├── db/schema/                # schema.sql — the whole DB schema, locked as-is
├── infra/sagemaker/          # PaddleOCR-VL + MedGemma: 2 independent SageMaker Async endpoints, deploy script + container defs
├── services/
│   ├── bot-gateway/          # implemented (Telegram webhook + echo-bot seed)
│   ├── parser-worker/        # implemented — chains both SageMaker hops
│   ├── scheduler/            # implemented — materializes and claims doses
│   └── notifier/             # implemented — sends the reminder + stop button
└── packages/
    ├── shared-config/        # env loading
    ├── shared-logger/        # structured logger + redaction allowlist
    ├── shared-schemas/       # Schedule, model-output, event + status validation
    ├── shared-db/            # Postgres pool, transactions, base repository
    └── shared-messaging/     # RabbitMQ topology, publisher, consumer
```

See `CLAUDE.md`'s "Repository layout" section for the internal layering
convention every service follows.

Local development:

```sh
npm install                 # installs all workspaces
cp services/bot-gateway/.env.example services/bot-gateway/.env
# fill in TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, WEBHOOK_URL

npm test                    # unit tests (Vitest)
docker compose -f dev.docker-compose.yml up --build
```

The DB schema is locked as-is for now — no migration layer. Postgres
applies `db/schema/schema.sql` itself on first boot (via
`docker-entrypoint-initdb.d`), so a fresh `docker compose up` just works. If
the schema ever needs to change, edit `schema.sql` directly and
`docker compose down -v` to reinitialize.

All four services are implemented. A photo is ingested, parsed through both
SageMaker endpoints, and offered back as a confirmation keyboard; confirmed
medications are persisted, materialized into `doses`, and delivered as
Telegram reminders every 15 minutes.

Every reminder carries a button that stops that medication — which is what
makes open-ended (`ongoing`) prescriptions safe to remind about
indefinitely. A medication whose duration the model could not read produces
no reminders at all: unknown is not the same as open-ended, and guessing a
course length is not something this system does.

AWS resources beyond the two endpoints (the SQS results queue, its access
policy, the SNS subscriptions, parser-worker's IAM policy, and the S3
lifecycle rules) are documented in `infra/aws/README.md`; none of them are
created by the SageMaker deploy script.

---
