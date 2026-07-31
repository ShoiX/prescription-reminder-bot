import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { isMimeTypeAllowed, isSizeAllowed, sniffFileType } from '../security/upload-guard.js';
import { stripExif } from '../image/strip-exif.js';
import { publishPrescriptionUploaded } from '../messaging/publish-prescription-uploaded.js';
import { DEFAULT_TIMEZONE } from '../dates/timezone.js';

/**
 * @typedef {{ok: true, prescriptionId: string}} IngestSuccess
 * @typedef {{ok: false, reason: 'rate_limited'|'too_large'|'invalid_type'|'processing_failed'}} IngestFailure
 */

/**
 * Ingests a single prescription photo: rate limit, size check, download,
 * MIME sniff (real content, never a claimed type), EXIF strip, upload to
 * S3, record the row, then announce it for parsing. Cheapest checks run
 * first so an abusive or oversized request is rejected before any network
 * download.
 *
 * Collaborators are injected rather than imported: a repository or a
 * publisher held as a module singleton would open a database pool and an
 * AMQP connection at import time, which is both untestable and not a
 * decision this layer should be making.
 * @param {object} params
 * @param {string} params.telegramId - the sender's Telegram id.
 * @param {{file_id: string, file_size?: number}} params.photoSize
 * @param {(fileId: string) => Promise<Buffer>} params.downloadPhoto
 * @param {{isAllowed: (key: string) => boolean}} params.rateLimiter
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @param {{users: object, prescriptions: object, imageStore: object, publisher: object}} params.deps
 * @returns {Promise<IngestSuccess|IngestFailure>}
 */
export async function ingestPrescriptionPhoto({
  telegramId,
  photoSize,
  downloadPhoto,
  rateLimiter,
  logger,
  deps,
}) {
  if (!rateLimiter.isAllowed(String(telegramId))) {
    return { ok: false, reason: 'rate_limited' };
  }

  if (typeof photoSize.file_size === 'number' && !isSizeAllowed(photoSize.file_size)) {
    return { ok: false, reason: 'too_large' };
  }

  let buffer;
  try {
    buffer = await downloadPhoto(photoSize.file_id);
  } catch (err) {
    logger.error('photo_download_failed', { telegramId, errorMessage: err.message });
    return { ok: false, reason: 'processing_failed' };
  }

  if (!isSizeAllowed(buffer.byteLength)) {
    return { ok: false, reason: 'too_large' };
  }

  const fileType = await sniffFileType(buffer);
  if (!isMimeTypeAllowed(fileType)) {
    return { ok: false, reason: 'invalid_type' };
  }

  let prescriptionId;
  let userId;

  try {
    const stripped = await stripExif(buffer);
    const user = await deps.users.ensure({ telegramId, timezone: DEFAULT_TIMEZONE });
    userId = user.id;

    const { imageKey } = await deps.imageStore.store({ userId, buffer: stripped, fileType });
    const prescription = await deps.prescriptions.create({ userId, imageKey });
    prescriptionId = prescription.id;

    await publishPrescriptionUploaded({
      publisher: deps.publisher,
      prescriptionId,
      userId,
      telegramId,
      imageKey,
      contentType: fileType.mime,
    });

    logger.info('prescription_ingested', { userId, prescriptionId, imageKey });
    return { ok: true, prescriptionId };
  } catch (err) {
    logger.error('photo_processing_failed', { telegramId, prescriptionId, errorMessage: err.message });

    // If the row was created but the publish failed, nothing will ever
    // pick it up — the event is what starts the pipeline. Mark it failed
    // so it doesn't sit looking like work in progress. Re-publishing stuck
    // `uploaded` rows from a sweeper would be the more complete answer,
    // but that is scheduler-shaped and out of scope here.
    if (prescriptionId) {
      await deps.prescriptions
        .transitionStatus({
          id: prescriptionId,
          userId,
          from: PRESCRIPTION_STATUS.UPLOADED,
          to: PRESCRIPTION_STATUS.FAILED,
        })
        .catch(() => {
          // Best-effort; the original failure is already logged.
        });
    }

    return { ok: false, reason: 'processing_failed' };
  }
}
