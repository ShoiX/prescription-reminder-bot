import { CopyObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { assertS3UriWithin } from './s3-uri.js';

// The model envelope for 20 medications is a few kilobytes; a megabyte is
// a generous ceiling on an object this service did not write.
const MAX_OUTPUT_BYTES = 1024 * 1024;

/**
 * Moves payloads between the image bucket and the SageMaker async bucket.
 *
 * The two buckets stay separate deliberately. The SageMaker execution
 * role's S3 permissions are scoped to the async bucket only, so widening
 * them to reach the image bucket would give both model containers read
 * access to every user's raw prescription photo. A server-side copy costs
 * one API call and keeps that boundary intact — and lets the two buckets
 * carry different lifecycle rules, since user images need a retention
 * policy while model I/O is disposable scratch.
 * @param {object} params
 * @param {import('@aws-sdk/client-s3').S3Client} params.client
 * @param {string} params.sourceBucket - where bot-gateway put the image.
 * @param {string} params.asyncBucket - what SageMaker can read and write.
 * @param {string} [params.inputPrefix]
 * @param {{info: Function}} params.logger
 * @returns {{copyImageToAsyncInput: Function, readJsonObject: Function}}
 */
export function createAsyncPayloadStore({
  client,
  sourceBucket,
  asyncBucket,
  inputPrefix = 'input/prescriptions',
  logger,
}) {
  /**
   * Copies a prescription image into the async bucket, server-side.
   *
   * The destination key is derived from the prescription id alone, so a
   * redelivered message copies to the same place — the operation is
   * naturally idempotent rather than needing a guard.
   *
   * Both buckets must be in the same region; a cross-region copy is slow
   * and billed as transfer.
   * @param {object} params
   * @param {string} params.prescriptionId
   * @param {string} params.imageKey - key in the image bucket.
   * @param {string} params.contentType - sniffed `image/*` type.
   * @returns {Promise<{inputKey: string}>}
   */
  const copyImageToAsyncInput = async ({ prescriptionId, imageKey, contentType }) => {
    const extension = contentType.split('/')[1] ?? 'jpg';
    const inputKey = `${inputPrefix}/${prescriptionId}/source.${extension}`;

    await client.send(
      new CopyObjectCommand({
        Bucket: asyncBucket,
        Key: inputKey,
        // Encoded even though our own keys use a safe character set — the
        // copy source is a path, not a bound parameter.
        CopySource: `${sourceBucket}/${encodeURI(imageKey)}`,
        MetadataDirective: 'COPY',
        ServerSideEncryption: 'AES256',
      }),
    );

    logger.info('image_copied_to_async_input', { prescriptionId, objectKey: inputKey });
    return { inputKey };
  };

  /**
   * Reads and parses a JSON object the models wrote.
   *
   * Re-checks the URI even though the notification validator already did:
   * this function is what actually dereferences it, so the guarantee
   * belongs here too rather than depending on every caller having checked.
   * @param {object} params
   * @param {string} params.s3Uri
   * @param {string} params.expectedKeyPrefix
   * @param {number} [params.maxBytes]
   * @returns {Promise<object>} the parsed JSON.
   * @throws {Error} if the URI points elsewhere, the object is too large,
   *   or it isn't valid JSON.
   */
  const readJsonObject = async ({ s3Uri, expectedKeyPrefix, maxBytes = MAX_OUTPUT_BYTES }) => {
    const { bucket, key } = assertS3UriWithin({
      uri: s3Uri,
      expectedBucket: asyncBucket,
      expectedKeyPrefix,
    });

    const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));

    if (typeof response.ContentLength === 'number' && response.ContentLength > maxBytes) {
      throw new Error('model output object is larger than the allowed maximum');
    }

    const text = await response.Body.transformToString();
    if (text.length > maxBytes) {
      throw new Error('model output object is larger than the allowed maximum');
    }

    try {
      return JSON.parse(text);
    } catch {
      // The parse error message would quote the offending content, which
      // is model output and must not travel any further than this line.
      throw new Error('model output was not valid JSON');
    }
  };

  return { copyImageToAsyncInput, readJsonObject };
}
