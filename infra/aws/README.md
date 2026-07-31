# AWS resources outside SageMaker

`infra/sagemaker/` deploys the two model endpoints. This document covers
everything else parser-worker needs, none of which the deploy script
creates: the results queue, its access policy, the SNS subscriptions, the
worker's own IAM policy, and the S3 lifecycle rules.

Set the same variables `infra/sagemaker/env.sh` uses (`AWS_REGION`,
`ACCOUNT_ID`, `S3_BUCKET`) before running anything below.

## Why a queue at all

SageMaker Async Inference splits one logical call into two halves minutes
apart: `invoke_endpoint_async` returns immediately, and the result is
announced on an SNS topic once the inference finishes. SNS on its own is
fire-and-forget — if parser-worker happens to be restarting, the
notification is gone and the prescription is stranded.

All four topics therefore fan into one SQS queue, which holds notifications
until the worker actually reads them, redelivers on failure, and parks
anything unprocessable in a dead-letter queue.

## 1. Results queue and DLQ

```bash
aws sqs create-queue --queue-name prescription-bot-sagemaker-results-dlq

DLQ_ARN=$(aws sqs get-queue-attributes \
  --queue-url "$(aws sqs get-queue-url --queue-name prescription-bot-sagemaker-results-dlq --query QueueUrl --output text)" \
  --attribute-names QueueArn --query 'Attributes.QueueArn' --output text)

aws sqs create-queue \
  --queue-name prescription-bot-sagemaker-results \
  --attributes "{
    \"MessageRetentionPeriod\": \"1209600\",
    \"VisibilityTimeout\": \"60\",
    \"RedrivePolicy\": \"{\\\"deadLetterTargetArn\\\":\\\"$DLQ_ARN\\\",\\\"maxReceiveCount\\\":\\\"5\\\"}\"
  }"
```

`maxReceiveCount: 5` is what moves a message parser-worker keeps refusing
into the DLQ. The worker deliberately does **not** delete a message it
could not validate — a rejected notification is the only evidence of
whatever produced it, so it is left to redrive rather than discarded.

## 2. Queue policy — the load-bearing one

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Service": "sns.amazonaws.com" },
    "Action": "sqs:SendMessage",
    "Resource": "arn:aws:sqs:REGION:ACCOUNT_ID:prescription-bot-sagemaker-results",
    "Condition": {
      "ArnEquals": {
        "aws:SourceArn": [
          "arn:aws:sns:REGION:ACCOUNT_ID:paddleocr-vl-success",
          "arn:aws:sns:REGION:ACCOUNT_ID:paddleocr-vl-error",
          "arn:aws:sns:REGION:ACCOUNT_ID:medgemma-success",
          "arn:aws:sns:REGION:ACCOUNT_ID:medgemma-error"
        ]
      }
    }
  }]
}
```

**Do not relax the `aws:SourceArn` condition.** It is what makes it safe for
parser-worker to skip SNS signature verification: nothing but those four
topics can put a message on the queue in the first place. Without it,
anyone who learns the queue URL could inject a notification, and the
worker's endpoint-name check alone would happily accept a well-formed
forgery. If this condition is ever loosened, signature verification has to
be added in `src/sagemaker/notification.schema.js`.

## 3. Subscriptions

```bash
QUEUE_ARN=$(aws sqs get-queue-attributes \
  --queue-url "$(aws sqs get-queue-url --queue-name prescription-bot-sagemaker-results --query QueueUrl --output text)" \
  --attribute-names QueueArn --query 'Attributes.QueueArn' --output text)

for TOPIC in paddleocr-vl-success paddleocr-vl-error medgemma-success medgemma-error; do
  aws sns subscribe \
    --topic-arn "arn:aws:sns:$AWS_REGION:$ACCOUNT_ID:$TOPIC" \
    --protocol sqs \
    --notification-endpoint "$QUEUE_ARN"
done
```

Leave **raw message delivery off** (the default). Keeping the SNS envelope
gives parser-worker `TopicArn` as a check independent of the endpoint name
inside the notification — two separate things that both have to be right.

## 4. parser-worker's IAM policy

This is the worker's own principal, distinct from
`PrescriptionBotSageMakerExecutionRole`, which the endpoints assume.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::PRESCRIPTION_IMAGE_BUCKET/prescriptions/*"
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::S3_BUCKET/*"
    },
    {
      "Effect": "Allow",
      "Action": "sagemaker:InvokeEndpointAsync",
      "Resource": [
        "arn:aws:sagemaker:REGION:ACCOUNT_ID:endpoint/prescription-bot-paddleocr-vl",
        "arn:aws:sagemaker:REGION:ACCOUNT_ID:endpoint/prescription-bot-medgemma"
      ]
    },
    {
      "Effect": "Allow",
      "Action": ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"],
      "Resource": "arn:aws:sqs:REGION:ACCOUNT_ID:prescription-bot-sagemaker-results"
    }
  ]
}
```

Note what is **not** here: the SageMaker execution role gets no access to
the prescription-image bucket. That is why parser-worker copies each image
into the async bucket rather than pointing the endpoint at the original —
widening that role would give both model containers read access to every
user's raw prescription photo, which is a far worse trade than one
server-side `CopyObject`.

## 5. S3 lifecycle rules

Two buckets with genuinely different needs, which is the other reason they
stay separate.

**Image bucket** — user photos are PHI-adjacent and must not linger. They
are deleted explicitly when a parse is confirmed or discarded; this rule is
the backstop for the ones that are neither.

```json
{
  "Rules": [{
    "ID": "expire-prescription-images",
    "Filter": { "Prefix": "prescriptions/" },
    "Status": "Enabled",
    "Expiration": { "Days": 7 }
  }]
}
```

**Async bucket** — model input and output are disposable scratch. One day
is enough to debug a failed run.

```json
{
  "Rules": [
    {
      "ID": "expire-async-input",
      "Filter": { "Prefix": "input/" },
      "Status": "Enabled",
      "Expiration": { "Days": 1 }
    },
    {
      "ID": "expire-async-output",
      "Filter": { "Prefix": "output/" },
      "Status": "Enabled",
      "Expiration": { "Days": 1 }
    }
  ]
}
```

Apply with `aws s3api put-bucket-lifecycle-configuration`.

Both buckets should also have default encryption enabled. parser-worker and
bot-gateway set `ServerSideEncryption: AES256` on every put and copy
regardless — a bucket-level default is invisible in this repo and silently
lost if the bucket is ever recreated, so the explicit header is the one the
code depends on.

## Region

Both buckets must be in the same region, or the server-side `CopyObject`
between them is slow and billed as cross-region transfer. Note that
`infra/sagemaker/env.sh.example` uses `ap-southeast-1` while the IAM snippet
in that README exports `us-east-1` — pick one and use it consistently.
