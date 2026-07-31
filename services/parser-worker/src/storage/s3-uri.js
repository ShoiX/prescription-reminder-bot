const S3_URI_PATTERN = /^s3:\/\/([^/]+)\/(.+)$/;

/**
 * Splits an `s3://bucket/key` URI into its parts.
 * @param {string} uri
 * @returns {{bucket: string, key: string}|null} null if it isn't an S3 URI.
 */
export function parseS3Uri(uri) {
  const match = S3_URI_PATTERN.exec(uri ?? '');
  if (!match) {
    return null;
  }
  return { bucket: match[1], key: match[2] };
}

/**
 * Asserts an S3 URI points where we expect before anything reads it.
 *
 * The URI arrives inside a notification message, so it is attacker-relevant
 * input: without this check, anyone able to place a message on the results
 * queue could point this worker at an arbitrary object in any bucket the
 * worker's credentials can reach, and have its contents parsed as a model
 * envelope.
 * @param {object} params
 * @param {string} params.uri - the S3 URI to check.
 * @param {string} params.expectedBucket - the only acceptable bucket.
 * @param {string} params.expectedKeyPrefix - the only acceptable key prefix.
 * @returns {{bucket: string, key: string}} the parsed URI when it is safe.
 * @throws {Error} if it is malformed, or points anywhere else.
 */
export function assertS3UriWithin({ uri, expectedBucket, expectedKeyPrefix }) {
  const parsed = parseS3Uri(uri);

  if (!parsed) {
    throw new Error('output location is not an S3 URI');
  }
  if (parsed.bucket !== expectedBucket) {
    throw new Error('output location is in an unexpected bucket');
  }
  if (!parsed.key.startsWith(expectedKeyPrefix)) {
    throw new Error('output location is under an unexpected prefix');
  }

  return parsed;
}
