import { z } from 'zod';
import { decodeInferenceId, HOPS } from './inference-id.js';
import { assertS3UriWithin } from '../storage/s3-uri.js';

/**
 * The envelope SNS wraps around a message when raw message delivery is
 * off. Leaving it off is deliberate: it gives us `TopicArn` as a second,
 * independent thing to check alongside the endpoint name inside.
 */
export const snsEnvelopeSchema = z.object({
  Type: z.string(),
  MessageId: z.string(),
  TopicArn: z.string(),
  Message: z.string(),
  Timestamp: z.string().optional(),
});

/**
 * The SageMaker async inference notification, as published to the success
 * and error topics.
 */
export const sagemakerNotificationSchema = z.object({
  inferenceId: z.string().max(64),
  invocationStatus: z.enum(['Completed', 'Failed']),
  requestParameters: z.object({
    endpointName: z.string().max(200),
    inputLocation: z.string().max(2048).optional(),
    accept: z.string().max(200).optional(),
  }),
  responseParameters: z
    .object({
      outputLocation: z.string().max(2048),
      contentType: z.string().max(200).optional(),
    })
    .optional(),
  failureReason: z.string().optional(),
  eventTime: z.string().optional(),
});

/**
 * Validates one SQS message body end to end and returns what the handlers
 * need, or throws.
 *
 * Everything here runs *before* any S3 object is fetched, because the
 * message is untrusted input. The checks, in order:
 *
 * 1. It parses as an SNS envelope.
 * 2. Its `TopicArn` is one of our four topics. (No SNS signature check is
 *    needed on top of this: the SQS queue policy restricts
 *    `sqs:SendMessage` to exactly those topic ARNs, so nothing else can
 *    put a message on the queue in the first place. If that policy is ever
 *    relaxed, signature verification has to be added here.)
 * 3. The inner message parses as a SageMaker notification.
 * 4. Its endpoint is one of ours.
 * 5. Its `inferenceId` is one this service could have minted.
 * 6. The hop encoded in the id matches the endpoint that reported it —
 *    catching a spoofed or misrouted subscription.
 * 7. Any output location is inside our async bucket, under the prefix that
 *    endpoint writes to.
 * @param {object} params
 * @param {string} params.body - the raw SQS message body.
 * @param {Set<string>|string[]} params.allowedTopicArns
 * @param {{ocr: string, sig: string}} params.endpointNames
 * @param {string} params.asyncBucket
 * @param {{ocr: string, sig: string}} params.outputPrefixes
 * @returns {{testNotification: true}
 *   | {prescriptionId: string, hop: string, endpointName: string,
 *      invocationStatus: string, outputLocation: string|null, outputKey: string|null}}
 *   `{testNotification: true}` for SageMaker's own config-validation ping,
 *   which the caller should acknowledge and discard.
 * @throws {Error} if any check fails.
 */
export function assertSageMakerNotification({
  body,
  allowedTopicArns,
  endpointNames,
  asyncBucket,
  outputPrefixes,
}) {
  const allowed = allowedTopicArns instanceof Set ? allowedTopicArns : new Set(allowedTopicArns);

  const envelope = snsEnvelopeSchema.parse(JSON.parse(body));
  if (!allowed.has(envelope.TopicArn)) {
    throw new Error('notification came from an unrecognised SNS topic');
  }

  const message = JSON.parse(envelope.Message);

  // SageMaker publishes its own TestNotification to these topics when it
  // validates an endpoint's notification config. It is a legitimate,
  // signed message that simply isn't an inference result — it carries no
  // inferenceId, invocationStatus, or requestParameters. Treating it as a
  // rejection would leave it on the queue to burn its whole receive budget
  // and land in the dead-letter queue, logging an error each time, which
  // is precisely the noise that makes real errors easy to miss.
  if (message?.eventName === 'TestNotification') {
    return { testNotification: true };
  }

  const notification = sagemakerNotificationSchema.parse(message);
  const { endpointName } = notification.requestParameters;

  const hopForEndpoint =
    endpointName === endpointNames.ocr
      ? HOPS.OCR
      : endpointName === endpointNames.sig
        ? HOPS.SIG
        : null;

  if (!hopForEndpoint) {
    throw new Error('notification came from an unrecognised endpoint');
  }

  const decoded = decodeInferenceId(notification.inferenceId);
  if (!decoded) {
    throw new Error('notification carries an inference id this service did not mint');
  }
  if (decoded.hop !== hopForEndpoint) {
    throw new Error('notification hop does not match the endpoint that reported it');
  }

  let outputLocation = null;
  let outputKey = null;

  if (notification.responseParameters?.outputLocation) {
    outputLocation = notification.responseParameters.outputLocation;
    ({ key: outputKey } = assertS3UriWithin({
      uri: outputLocation,
      expectedBucket: asyncBucket,
      expectedKeyPrefix: outputPrefixes[decoded.hop],
    }));
  }

  return {
    prescriptionId: decoded.prescriptionId,
    hop: decoded.hop,
    endpointName,
    invocationStatus: notification.invocationStatus,
    outputLocation,
    outputKey,
  };
}
