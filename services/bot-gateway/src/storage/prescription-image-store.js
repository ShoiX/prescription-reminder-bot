import { randomUUID } from 'node:crypto';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { loadEnv } from '@prescription-bot/shared-config';

const env = loadEnv(['AWS_REGION', 'S3_BUCKET_NAME', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']);

// One client for the life of the process, not one per upload — the SDK's
// HTTP handler keeps a pooled, keep-alive connection agent tied to the
// client instance, so a fresh S3Client per call would mean a fresh
// connection pool per call (sockets accumulating, never reused).
const s3Client = new S3Client({
  region: env.AWS_REGION,
  credentials: {
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
  },
});

/**
 * Uploads a prescription image to S3 under a per-user, unique key.
 * Bucket-level default encryption is already configured on the S3 side,
 * so no per-object ServerSideEncryption override is set here.
 * @param {{
 *   userId: number|string,
 *   buffer: Buffer,
 *   fileType: {mime: string, ext: string},
 *   logger: {info: Function, error: Function},
 * }} params
 * @returns {Promise<{imageKey: string}>}
 * @throws if the S3 upload fails — callers are expected to catch this.
 */
export async function storePrescriptionImage({ userId, buffer, fileType, logger }) {
  const imageKey = `prescriptions/${userId}/${Date.now()}-${randomUUID()}.${fileType.ext}`;

  await s3Client.send(
    new PutObjectCommand({
      Bucket: env.S3_BUCKET_NAME,
      Key: imageKey,
      Body: buffer,
      ContentType: fileType.mime,
    }),
  );

  logger.info('uploaded_to_s3', { userId, imageKey, sizeBytes: buffer.byteLength });
  return { imageKey };
}
