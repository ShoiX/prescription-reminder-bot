import { randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

const DELETE_BATCH_SIZE = 1000;

/**
 * Builds the store that holds users' prescription images.
 *
 * The S3 client is created once per store, not once per upload — the SDK's
 * HTTP handler keeps a pooled, keep-alive connection agent tied to the
 * client instance, so a fresh S3Client per call would mean a fresh
 * connection pool per call (sockets accumulating, never reused).
 *
 * `credentials` is optional. Omitting it lets the SDK fall through to its
 * default credential chain, so the same code runs against an instance
 * profile or task role in a deployed environment and static keys locally.
 * @param {object} params
 * @param {string} params.region
 * @param {string} params.bucket
 * @param {{accessKeyId: string, secretAccessKey: string}} [params.credentials]
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {{store: Function, remove: Function, removeUserPrefix: Function}}
 */
export function createPrescriptionImageStore({ region, bucket, credentials, logger }) {
  const client = new S3Client(credentials ? { region, credentials } : { region });

  /**
   * The prefix holding one user's images. Keyed by internal `users.id`
   * rather than Telegram id so that deleting a user's data is a single
   * prefix delete against an identifier this system owns.
   * @param {string} userId - internal user id.
   * @returns {string} the S3 key prefix, with a trailing slash.
   */
  const userPrefix = (userId) => `prescriptions/${userId}/`;

  /**
   * Uploads a prescription image under a per-user, unique key.
   *
   * `ServerSideEncryption` is set explicitly even though the bucket has
   * default encryption. "Encrypted at rest" is a hard requirement, and a
   * bucket-level setting is invisible in this repo, unassertable in a
   * test, and silently lost if the bucket is ever recreated.
   * @param {object} params
   * @param {string} params.userId - internal user id.
   * @param {Buffer} params.buffer - EXIF-stripped image bytes.
   * @param {{mime: string, ext: string}} params.fileType - sniffed type,
   *   never a client-claimed one.
   * @returns {Promise<{imageKey: string}>}
   * @throws if the upload fails — callers are expected to catch this.
   */
  const store = async ({ userId, buffer, fileType }) => {
    const imageKey = `${userPrefix(userId)}${Date.now()}-${randomUUID()}.${fileType.ext}`;

    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: imageKey,
        Body: buffer,
        ContentType: fileType.mime,
        ServerSideEncryption: 'AES256',
      }),
    );

    logger.info('uploaded_to_s3', { userId, imageKey, sizeBytes: buffer.byteLength });
    return { imageKey };
  };

  /**
   * Deletes a single image, once its parse has been confirmed.
   * @param {{imageKey: string}} params
   * @returns {Promise<void>}
   */
  const remove = async ({ imageKey }) => {
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: imageKey }));
    logger.info('deleted_from_s3', { imageKey });
  };

  /**
   * Deletes every image belonging to a user, for `/delete_my_data`.
   * Paginates, because a user may have more objects than one list page.
   * @param {{userId: string}} params
   * @returns {Promise<{deleted: number}>} how many objects were removed.
   */
  const removeUserPrefix = async ({ userId }) => {
    const prefix = userPrefix(userId);
    let continuationToken;
    let deleted = 0;

    do {
      const listed = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          MaxKeys: DELETE_BATCH_SIZE,
          ContinuationToken: continuationToken,
        }),
      );

      const keys = (listed.Contents ?? []).map(({ Key }) => ({ Key }));
      if (keys.length > 0) {
        await client.send(
          new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys, Quiet: true } }),
        );
        deleted += keys.length;
      }

      continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
    } while (continuationToken);

    logger.info('deleted_user_images', { userId, medicationCount: deleted });
    return { deleted };
  };

  return { store, remove, removeUserPrefix };
}
