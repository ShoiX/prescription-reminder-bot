import { randomUUID } from 'node:crypto';

/**
 * STUBBED — logs what a real S3 upload would do and returns a fabricated
 * key, behind the interface a future pass will implement for real with
 * @aws-sdk/client-s3. Nothing is actually persisted yet.
 * @param {{userId: number|string, buffer: Buffer, logger: {info: Function}}} params
 * @returns {Promise<{imageKey: string}>}
 */
export async function storePrescriptionImage({ userId, buffer, logger }) {
  const imageKey = `prescriptions/${userId}/${Date.now()}-${randomUUID()}.jpg`;
  logger.info('would_upload_to_s3', { userId, imageKey, sizeBytes: buffer.byteLength });
  return { imageKey };
}
