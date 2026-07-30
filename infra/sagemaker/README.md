# SageMaker sig-structuring endpoints

Defines the SageMaker resources for the prescription sig-structuring step:
**two independent, single-container Async Inference endpoints** — one for
PaddleOCR-VL, one for MedGemma 4B — each `MinCapacity: 0` so they scale to
zero between requests. See `CLAUDE.md` / `README.md` (repo root) for how
this fits into the overall bot-gateway → parser-worker → SageMaker flow.

## Why two endpoints (after two other designs failed)

This went through three real designs, in order:

1. **A two-container Serial Inference Pipeline behind one Async endpoint.**
   Rejected outright by SageMaker: `CreateEndpointConfig` fails with
   `"Multi-Container is not supported when specifying an
   AsyncInferenceConfig"`. Not a config mistake — a hard API-level
   restriction, confirmed via a real deploy attempt.
2. **Both models merged into one container/process**, to keep the
   single-cold-start property. This deployed and passed its health check
   (`/ping` only constructs both models, doesn't run real inference), but
   failed on the first real request:
   `CUDNN_STATUS_NOT_INITIALIZED` inside PaddleOCR-VL's internal worker.
   Root cause: `paddlex` (PaddleOCR-VL's engine) forks a separate "cv
   worker" process lazily, at the *first* `predict()` call — by which point
   `torch`/MedGemma had already initialized a CUDA context in the same
   process (loaded right after PaddleOCR-VL's constructor). CUDA contexts
   don't survive `fork()`; the forked worker inherited a broken one.
3. **Two fully independent endpoints (current design).** Each model in its
   own container/process/instance — no shared CUDA context, so the fork
   conflict from (2) can't happen, and no multi-container restriction from
   (1) applies since each endpoint only ever has one container. The
   accepted cost: two independent cold starts per request instead of one
   (parser-worker invokes `paddleocr-vl`, awaits its SNS result, then
   invokes `medgemma` with that result, awaits its SNS result) — worse
   worst-case latency, but this is a portfolio project where cold starts
   were already an accepted tradeoff, not a production latency target.

## Container contract

1. **`containers/paddleocr-vl/`** — accepts `image/jpeg` or `image/png`.
   Returns `application/json`: `{"raw_text": "<ocr text>"}`.
2. **`containers/medgemma/`** — accepts `application/json`
   `{"raw_text": "<ocr text>"}`. Returns `application/json` matching
   `packages/shared-schemas/src/model-output.schema.js`'s envelope exactly:
   ```jsonc
   { "status": "ok", "medications": [{ "medicine": "...", "schedule": { ... } }, ...] }
   { "status": "no_sig_found", "reason": "..." }
   { "status": "unreadable", "reason": "..." }
   ```
   `medications` is an array, not a single object — one prescription photo
   commonly lists more than one drug. A medication that can't be read
   confidently is left out of the array rather than guessed.

Neat consequence of the content types lining up: `paddleocr-vl`'s own async
**output** S3 object (`{"raw_text": ...}`) can be passed directly as
`medgemma`'s async **input** location — parser-worker doesn't need to
download, transform, and re-upload anything between the two steps, just
pass the S3 URI through.

`medgemma`'s output is only checked for being valid JSON (falling back to
an `unreadable` envelope if not) — validating the envelope's *shape*
against `packages/shared-schemas/src/model-output.schema.js` is
parser-worker's job, not duplicated in Python here.

PaddleOCR-VL runs on **CPU** (`ml.m5.xlarge` by default), MedGemma on
**GPU** (`ml.g5.xlarge`). PaddleOCR-VL *could* safely run on GPU now too
(the earlier CUDA-fork conflict only happened when sharing a process with
`torch` — that's moot once isolated in its own container), but CPU is
deliberate here for a different reason: it's the much lighter of the two
models, and putting it on a plain compute instance means it draws from a
separate service quota than `ml.g5.xlarge` — the two endpoints don't
contend for the same capped GPU quota, which otherwise blocks running both
simultaneously until AWS approves an increase (see `SAGEMAKER_INSTANCE_TYPE`
overrides below if you want to move it back to GPU instead).

**Status**: `medgemma` has been confirmed working end to end against real
GPU hardware, including multi-medication output — real `/invocations` calls
against `test-payloads/medgemma-ok.json` and `medgemma-multi-med.json` both
returned the exact expected envelope. `paddleocr-vl` was last confirmed
passing its health check (model loads and constructs correctly) on the
`ml.g5.xlarge` GPU version, before the CPU/`ml.m5.xlarge` switch — hasn't
been redeployed or given a real `/invocations` test since. Chaining the two
(feeding `paddleocr-vl`'s output into `medgemma` as input) hasn't been
tried yet either. The `ml.g5.xlarge` quota increase request is still
pending, but no longer blocking — moving `paddleocr-vl` to a CPU instance
means the two endpoints no longer share that quota at all.

## IAM execution role

One shared role for both endpoints (simpler to manage; no strong reason to
split it for a portfolio project). `iam/trust-policy.json` +
`iam/execution-role-policy.json` define it — scoped to both ECR repos, the
async S3 bucket, all four SNS topics (two per model), and both endpoints'
CloudWatch log groups. `execution-role-policy.json` has
`AWS_REGION_PLACEHOLDER` / `ACCOUNT_ID_PLACEHOLDER` / `S3_BUCKET_PLACEHOLDER`
tokens — substitute them before applying:

```sh
export AWS_REGION=us-east-1
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export S3_BUCKET="prescription-bot-sagemaker-async-$ACCOUNT_ID"

sed -e "s/AWS_REGION_PLACEHOLDER/$AWS_REGION/g" \
    -e "s/ACCOUNT_ID_PLACEHOLDER/$ACCOUNT_ID/g" \
    -e "s/S3_BUCKET_PLACEHOLDER/$S3_BUCKET/g" \
    iam/execution-role-policy.json > /tmp/execution-role-policy.json

aws iam create-role \
  --role-name PrescriptionBotSageMakerExecutionRole \
  --assume-role-policy-document file://iam/trust-policy.json

aws iam put-role-policy \
  --role-name PrescriptionBotSageMakerExecutionRole \
  --policy-name PrescriptionBotSageMakerExecutionPolicy \
  --policy-document file:///tmp/execution-role-policy.json

aws iam get-role --role-name PrescriptionBotSageMakerExecutionRole \
  --query Role.Arn --output text
# -> use this as SAGEMAKER_EXECUTION_ROLE_ARN
```

If you already created this role against an older policy (single endpoint,
or the merged-container version), just rerun `put-role-policy` above with
the updated file — it overwrites the existing inline policy in place.

Note the CloudWatch Logs statement hardcodes the two *default* endpoint
names (`prescription-bot-paddleocr-vl`, `prescription-bot-medgemma`) — if
you override `PADDLEOCR_VL_ENDPOINT_NAME`/`MEDGEMMA_ENDPOINT_NAME`, update
the policy to match.

Separately, whatever identity you run `aws`/`deploy_endpoint.py` as needs
`iam:PassRole` on this role's ARN (condition:
`iam:PassedToService = sagemaker.amazonaws.com`) plus the usual
`sagemaker:Create*`/`application-autoscaling:*`/`cloudwatch:PutMetricAlarm`
permissions — a different IAM principal from the execution role above, and
commonly the thing that's missing if `create_model`/`create_endpoint_config`
fails with `AccessDenied` even though the execution role itself looks
right.

## Build and push the images

Not automated here — build and push each image to your own ECR repo:

```sh
aws ecr get-login-password --region "$AWS_REGION" \
  | docker login --username AWS --password-stdin "$ECR_REGISTRY"

docker build -t "$ECR_REGISTRY/paddleocr-vl:latest" containers/paddleocr-vl
docker push "$ECR_REGISTRY/paddleocr-vl:latest"

docker build -t "$ECR_REGISTRY/medgemma:latest" containers/medgemma
docker push "$ECR_REGISTRY/medgemma:latest"
```

If `CreateModel` later rejects an image with an `Unsupported manifest media
type` error: SageMaker's `CreateModel` only accepts a plain Docker V2
Schema 2 manifest. Two known causes on this project, check both:
- **buildx defaults** (attestations): add `--provenance=false --sbom=false`
  to the `docker build` above.
- **containerd image store**: check `docker info --format
  '{{json .DriverStatus}}'` — if it shows `io.containerd.snapshotter.v1`,
  disable it (this was the actual cause here, on Docker Engine 29.x with no
  `/etc/docker/daemon.json` — that store appears to default on now):
  ```sh
  sudo tee /etc/docker/daemon.json <<'EOF'
  { "features": { "containerd-snapshotter": false } }
  EOF
  sudo systemctl restart docker
  ```
  then rebuild. One-time, per-machine fix.

Verify before deploying — cheaper than finding out from a failed
`CreateModel` call again:

```sh
aws ecr describe-images --repository-name paddleocr-vl --region "$AWS_REGION" \
  --query 'imageDetails[?imageTags[0]==`latest`].imageManifestMediaType' --output text
# should print: application/vnd.docker.distribution.manifest.v2+json
```

## Deploy

```sh
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
```

Required env vars — common to both models:

| Var | Meaning |
|---|---|
| `AWS_REGION` | region to create resources in |
| `SAGEMAKER_EXECUTION_ROLE_ARN` | IAM role SageMaker assumes |
| `S3_ASYNC_OUTPUT_PATH` | `s3://bucket/prefix` — each model's results go under `<this>/<model-name>/` |

Required per `--model`:

| Model | Vars |
|---|---|
| `paddleocr-vl` | `PADDLEOCR_VL_IMAGE_URI`, `SNS_PADDLEOCR_VL_SUCCESS_TOPIC_ARN`, `SNS_PADDLEOCR_VL_ERROR_TOPIC_ARN` |
| `medgemma` | `MEDGEMMA_IMAGE_URI`, `SNS_MEDGEMMA_SUCCESS_TOPIC_ARN`, `SNS_MEDGEMMA_ERROR_TOPIC_ARN`, `HF_TOKEN` (gated model — account must accept the Health AI Developer Foundation terms for `google/medgemma-4b-it`) |

Optional per model: `PADDLEOCR_VL_ENDPOINT_NAME`/`MEDGEMMA_ENDPOINT_NAME`
(defaults `prescription-bot-paddleocr-vl`/`prescription-bot-medgemma`),
`PADDLEOCR_VL_INSTANCE_TYPE`/`MEDGEMMA_INSTANCE_TYPE` (defaults
`ml.m5.xlarge`/`ml.g5.xlarge` — see "Container contract" above for why
`paddleocr-vl` defaults to a CPU instance).

```sh
python deploy_endpoint.py --model paddleocr-vl --dry-run
python deploy_endpoint.py --model paddleocr-vl

python deploy_endpoint.py --model medgemma --dry-run
python deploy_endpoint.py --model medgemma
```

Deploying creates real, billed AWS resources — run this yourself with your
own credentials when you're ready, not as part of any automated workflow.

## Teardown

```sh
for name in prescription-bot-paddleocr-vl prescription-bot-medgemma; do
  aws sagemaker delete-endpoint --endpoint-name "$name" --region "$AWS_REGION"
  aws sagemaker delete-endpoint-config --endpoint-config-name "${name}-config" --region "$AWS_REGION"
  aws sagemaker delete-model --model-name "${name}-model" --region "$AWS_REGION"
done
```
