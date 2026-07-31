#!/usr/bin/env bash
#
# Creates the AWS resources parser-worker needs that deploy_endpoint.py does
# not: the SageMaker results queue, its access policy, the four SNS
# subscriptions, and parser-worker's own IAM policy.
#
# Safe to re-run — every step checks for an existing resource first.
#
# Usage:
#   cp infra/aws/env.sh.example infra/aws/env.sh   # then fill it in
#   source infra/aws/env.sh
#   ./infra/aws/setup.sh
#
# Requires: awscli v2, python3 (used only to escape JSON policy documents,
# which the AWS CLI's shorthand syntax mangles).

set -euo pipefail

QUEUE_NAME="prescription-bot-sagemaker-results"
DLQ_NAME="prescription-bot-sagemaker-results-dlq"
IAM_POLICY_NAME="PrescriptionBotParserWorkerPolicy"
MAX_RECEIVE_COUNT=5
VISIBILITY_TIMEOUT=60
# 14 days — the longest SQS allows. This queue is the only durable record
# that an inference finished, so retention should outlive any outage.
RETENTION_SECONDS=1209600

TOPIC_NAMES=(paddleocr-vl-success paddleocr-vl-error medgemma-success medgemma-error)

# ---------------------------------------------------------------- helpers

die() { echo "error: $*" >&2; exit 1; }
step() { echo; echo "==> $*"; }
skip() { echo "    already exists, skipping"; }

require_env() {
  for name in "$@"; do
    [[ -n "${!name:-}" ]] || die "$name is not set (source infra/aws/env.sh)"
  done
}

# Emits a JSON object with `value` embedded as a properly escaped string,
# so the AWS CLI receives one attribute rather than a mangled shorthand map.
json_attr() {
  python3 -c 'import json,sys; print(json.dumps({sys.argv[1]: sys.argv[2]}))' "$1" "$2"
}

require_env AWS_REGION ACCOUNT_ID PRESCRIPTION_IMAGE_BUCKET SAGEMAKER_ASYNC_BUCKET

PADDLEOCR_ENDPOINT="${PADDLEOCR_VL_ENDPOINT_NAME:-prescription-bot-paddleocr-vl}"
MEDGEMMA_ENDPOINT="${MEDGEMMA_ENDPOINT_NAME:-prescription-bot-medgemma}"

WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

# ------------------------------------------------- 0. verify the topics

step "Verifying the four SNS topics exist"

TOPIC_ARNS=()
for name in "${TOPIC_NAMES[@]}"; do
  arn="arn:aws:sns:${AWS_REGION}:${ACCOUNT_ID}:${name}"
  if aws sns get-topic-attributes --topic-arn "$arn" >/dev/null 2>&1; then
    echo "    ok  $arn"
    TOPIC_ARNS+=("$arn")
  else
    die "topic not found: $arn

infra/sagemaker/env.sh is stale — it still names the abandoned
single-pipeline topics. Check what the endpoints actually publish to:

  aws sns list-topics --query \"Topics[?contains(TopicArn,'paddleocr')||contains(TopicArn,'medgemma')]\"
  aws sagemaker describe-endpoint-config \\
    --endpoint-config-name ${MEDGEMMA_ENDPOINT}-config \\
    --query 'AsyncInferenceConfig.OutputConfig.NotificationConfig'

If they differ, either create these four topics and re-point the endpoint
configs, or edit TOPIC_NAMES in this script to match reality."
  fi
done

# --------------------------------------------------------- 1. DLQ first

step "Creating the dead-letter queue: $DLQ_NAME"

if DLQ_URL=$(aws sqs get-queue-url --queue-name "$DLQ_NAME" --query QueueUrl --output text 2>/dev/null); then
  skip
else
  DLQ_URL=$(aws sqs create-queue \
    --queue-name "$DLQ_NAME" \
    --attributes "MessageRetentionPeriod=${RETENTION_SECONDS}" \
    --query QueueUrl --output text)
  echo "    created $DLQ_URL"
fi

DLQ_ARN=$(aws sqs get-queue-attributes --queue-url "$DLQ_URL" \
  --attribute-names QueueArn --query 'Attributes.QueueArn' --output text)

# ------------------------------------------------------ 2. results queue

step "Creating the results queue: $QUEUE_NAME"

# maxReceiveCount is what eventually parks a message parser-worker keeps
# refusing. The worker deliberately does not delete a message it could not
# validate — that message is the only evidence of whatever produced it — so
# the redrive policy is what stops it cycling forever.
cat > "$WORKDIR/queue-attrs.json" <<JSON
{
  "MessageRetentionPeriod": "${RETENTION_SECONDS}",
  "VisibilityTimeout": "${VISIBILITY_TIMEOUT}",
  "RedrivePolicy": "{\"deadLetterTargetArn\":\"${DLQ_ARN}\",\"maxReceiveCount\":\"${MAX_RECEIVE_COUNT}\"}"
}
JSON

if QUEUE_URL=$(aws sqs get-queue-url --queue-name "$QUEUE_NAME" --query QueueUrl --output text 2>/dev/null); then
  skip
  aws sqs set-queue-attributes --queue-url "$QUEUE_URL" \
    --attributes "file://$WORKDIR/queue-attrs.json"
  echo "    attributes refreshed"
else
  QUEUE_URL=$(aws sqs create-queue --queue-name "$QUEUE_NAME" \
    --attributes "file://$WORKDIR/queue-attrs.json" \
    --query QueueUrl --output text)
  echo "    created $QUEUE_URL"
fi

QUEUE_ARN=$(aws sqs get-queue-attributes --queue-url "$QUEUE_URL" \
  --attribute-names QueueArn --query 'Attributes.QueueArn' --output text)

# ------------------------------------------------------- 3. queue policy

step "Attaching the queue policy"

# This is security, not plumbing. Granting sns.amazonaws.com without the
# aws:SourceArn condition lets ANY topic in ANY account send to this queue,
# and parser-worker's endpoint-name check alone would accept a well-formed
# forgery. It is also why the worker skips SNS signature verification — if
# this condition is ever loosened, that verification has to be added in
# services/parser-worker/src/sagemaker/notification.schema.js.
SOURCE_ARN_LIST=$(printf '"%s",' "${TOPIC_ARNS[@]}")
SOURCE_ARN_LIST="[${SOURCE_ARN_LIST%,}]"

QUEUE_POLICY=$(cat <<JSON
{
  "Version": "2012-10-17",
  "Statement": [{
    "Sid": "AllowOnlyOurSageMakerTopics",
    "Effect": "Allow",
    "Principal": { "Service": "sns.amazonaws.com" },
    "Action": "sqs:SendMessage",
    "Resource": "${QUEUE_ARN}",
    "Condition": { "ArnEquals": { "aws:SourceArn": ${SOURCE_ARN_LIST} } }
  }]
}
JSON
)

json_attr Policy "$QUEUE_POLICY" > "$WORKDIR/policy-attr.json"
aws sqs set-queue-attributes --queue-url "$QUEUE_URL" --attributes "file://$WORKDIR/policy-attr.json"
echo "    policy pinned to ${#TOPIC_ARNS[@]} topics"

# ------------------------------------------------------ 4. subscriptions

step "Subscribing the topics to the queue"

# Raw message delivery stays OFF (the default). Keeping the SNS envelope
# gives parser-worker TopicArn as a check independent of the endpoint name
# inside the notification — two separate facts that must both be right.
for arn in "${TOPIC_ARNS[@]}"; do
  existing=$(aws sns list-subscriptions-by-topic --topic-arn "$arn" \
    --query "Subscriptions[?Endpoint=='${QUEUE_ARN}'].SubscriptionArn" --output text)

  if [[ -n "$existing" && "$existing" != "None" ]]; then
    echo "    already subscribed: ${arn##*:}"
  else
    aws sns subscribe --topic-arn "$arn" --protocol sqs \
      --notification-endpoint "$QUEUE_ARN" --output text >/dev/null
    echo "    subscribed: ${arn##*:}"
  fi
done

# --------------------------------------------------------- 5. IAM policy

step "Creating the parser-worker IAM policy: $IAM_POLICY_NAME"

# parser-worker's own principal, distinct from the SageMaker execution role
# the endpoints assume. Note what is absent: the execution role gets no
# access to the image bucket. That is why parser-worker copies each image
# into the async bucket instead of pointing the endpoint at the original —
# widening that role would give both model containers read access to every
# user's raw prescription photo.
cat > "$WORKDIR/iam-policy.json" <<JSON
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadPrescriptionImages",
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::${PRESCRIPTION_IMAGE_BUCKET}/prescriptions/*"
    },
    {
      "Sid": "ReadWriteAsyncPayloads",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::${SAGEMAKER_ASYNC_BUCKET}/*"
    },
    {
      "Sid": "InvokeBothEndpoints",
      "Effect": "Allow",
      "Action": "sagemaker:InvokeEndpointAsync",
      "Resource": [
        "arn:aws:sagemaker:${AWS_REGION}:${ACCOUNT_ID}:endpoint/${PADDLEOCR_ENDPOINT}",
        "arn:aws:sagemaker:${AWS_REGION}:${ACCOUNT_ID}:endpoint/${MEDGEMMA_ENDPOINT}"
      ]
    },
    {
      "Sid": "DrainResultsQueue",
      "Effect": "Allow",
      "Action": ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"],
      "Resource": "${QUEUE_ARN}"
    }
  ]
}
JSON

IAM_POLICY_ARN="arn:aws:iam::${ACCOUNT_ID}:policy/${IAM_POLICY_NAME}"

if aws iam get-policy --policy-arn "$IAM_POLICY_ARN" >/dev/null 2>&1; then
  skip
  aws iam create-policy-version --policy-arn "$IAM_POLICY_ARN" \
    --policy-document "file://$WORKDIR/iam-policy.json" \
    --set-as-default --output text >/dev/null
  echo "    new default version created"
else
  aws iam create-policy --policy-name "$IAM_POLICY_NAME" \
    --policy-document "file://$WORKDIR/iam-policy.json" --output text >/dev/null
  echo "    created $IAM_POLICY_ARN"
fi

if [[ -n "${PARSER_WORKER_IAM_USER:-}" ]]; then
  aws iam attach-user-policy --user-name "$PARSER_WORKER_IAM_USER" --policy-arn "$IAM_POLICY_ARN"
  echo "    attached to user $PARSER_WORKER_IAM_USER"
elif [[ -n "${PARSER_WORKER_IAM_ROLE:-}" ]]; then
  aws iam attach-role-policy --role-name "$PARSER_WORKER_IAM_ROLE" --policy-arn "$IAM_POLICY_ARN"
  echo "    attached to role $PARSER_WORKER_IAM_ROLE"
else
  echo "    NOT attached — set PARSER_WORKER_IAM_USER or PARSER_WORKER_IAM_ROLE,"
  echo "    or attach it yourself:"
  echo "      aws iam attach-user-policy --user-name <user> --policy-arn $IAM_POLICY_ARN"
fi

# --------------------------------------------------- 6. S3 lifecycle rules

step "Applying S3 lifecycle rules"

# The async bucket is the urgent one. SageMaker writes the OCR result there
# as {"raw_text": "<the whole prescription>"} — PHI-adjacent plaintext this
# pipeline deliberately never reads, but which sits in S3 regardless. One
# day is enough to debug a failed run.
cat > "$WORKDIR/async-lifecycle.json" <<'JSON'
{
  "Rules": [
    {
      "ID": "expire-async-input",
      "Filter": { "Prefix": "input/" },
      "Status": "Enabled",
      "Expiration": { "Days": 1 },
      "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 1 }
    },
    {
      "ID": "expire-async-output",
      "Filter": { "Prefix": "output/" },
      "Status": "Enabled",
      "Expiration": { "Days": 1 },
      "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 1 }
    }
  ]
}
JSON

aws s3api put-bucket-lifecycle-configuration \
  --bucket "$SAGEMAKER_ASYNC_BUCKET" \
  --lifecycle-configuration "file://$WORKDIR/async-lifecycle.json"
echo "    ${SAGEMAKER_ASYNC_BUCKET}: input/ and output/ expire after 1 day"

# Images are deleted explicitly when a parse is confirmed or discarded.
# This rule is the backstop for the ones that are neither — a user who
# uploads a photo, receives the keyboard, and never taps anything.
cat > "$WORKDIR/image-lifecycle.json" <<'JSON'
{
  "Rules": [
    {
      "ID": "expire-prescription-images",
      "Filter": { "Prefix": "prescriptions/" },
      "Status": "Enabled",
      "Expiration": { "Days": 7 },
      "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 1 }
    }
  ]
}
JSON

aws s3api put-bucket-lifecycle-configuration \
  --bucket "$PRESCRIPTION_IMAGE_BUCKET" \
  --lifecycle-configuration "file://$WORKDIR/image-lifecycle.json"
echo "    ${PRESCRIPTION_IMAGE_BUCKET}: prescriptions/ expires after 7 days"

# ------------------------------------------------------------- 7. output

cat <<SUMMARY

==> Done. Paste into services/parser-worker/.env:

SAGEMAKER_RESULT_QUEUE_URL=${QUEUE_URL}
SNS_PADDLEOCR_VL_SUCCESS_TOPIC_ARN=${TOPIC_ARNS[0]}
SNS_PADDLEOCR_VL_ERROR_TOPIC_ARN=${TOPIC_ARNS[1]}
SNS_MEDGEMMA_SUCCESS_TOPIC_ARN=${TOPIC_ARNS[2]}
SNS_MEDGEMMA_ERROR_TOPIC_ARN=${TOPIC_ARNS[3]}

Verify the wiring end to end by publishing a test message to one topic and
watching it land on the queue:

  aws sns publish --topic-arn ${TOPIC_ARNS[0]} --message '{"test":true}'
  aws sqs receive-message --queue-url ${QUEUE_URL} --wait-time-seconds 10

parser-worker will reject that message (it is not a valid notification) and
deliberately not delete it, so purge the queue afterwards:

  aws sqs purge-queue --queue-url ${QUEUE_URL}
SUMMARY
