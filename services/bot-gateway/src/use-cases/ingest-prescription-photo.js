import { isMimeTypeAllowed, isSizeAllowed, sniffFileType } from '../security/upload-guard.js';
import { stripExif } from '../image/strip-exif.js';
import { storePrescriptionImage } from '../storage/prescription-image-store.js';
import { publishPrescriptionUploaded } from '../messaging/publish-prescription-uploaded.js';

/**
 * @typedef {{ok: true, imageKey: string}} IngestSuccess
 * @typedef {{ok: false, reason: 'rate_limited'|'too_large'|'invalid_type'|'processing_failed'}} IngestFailure
 */

/**
 * Orchestrates ingesting a single prescription photo: rate limit, size
 * check, download, MIME sniff (real content, never a claimed type), EXIF
 * strip, upload to S3, then hand off to the (currently stubbed) publish
 * step. Cheapest checks run first so an abusive or oversized request is
 * rejected before any network download.
 * @param {{
 *   userId: number|string,
 *   photoSize: {file_id: string, file_size?: number},
 *   downloadPhoto: (fileId: string) => Promise<Buffer>,
 *   rateLimiter: {isAllowed: (key: string) => boolean},
 *   logger: {info: Function, warn: Function, error: Function},
 * }} params
 * @returns {Promise<IngestSuccess|IngestFailure>}
 */
export async function ingestPrescriptionPhoto({ userId, photoSize, downloadPhoto, rateLimiter, logger }) {
  if (!rateLimiter.isAllowed(String(userId))) {
    return { ok: false, reason: 'rate_limited' };
  }

  if (typeof photoSize.file_size === 'number' && !isSizeAllowed(photoSize.file_size)) {
    return { ok: false, reason: 'too_large' };
  }

  let buffer;
  try {
    buffer = await downloadPhoto(photoSize.file_id);
  } catch (err) {
    logger.error('photo_download_failed', { userId, errorMessage: err.message });
    return { ok: false, reason: 'processing_failed' };
  }

  if (!isSizeAllowed(buffer.byteLength)) {
    return { ok: false, reason: 'too_large' };
  }

  const fileType = await sniffFileType(buffer);
  if (!isMimeTypeAllowed(fileType)) {
    return { ok: false, reason: 'invalid_type' };
  }

  try {
    const stripped = await stripExif(buffer);
    const { imageKey } = await storePrescriptionImage({ userId, buffer: stripped, fileType, logger });
    await publishPrescriptionUploaded({ userId, imageKey, logger });
    return { ok: true, imageKey };
  } catch (err) {
    logger.error('photo_processing_failed', { userId, errorMessage: err.message });
    return { ok: false, reason: 'processing_failed' };
  }
}
