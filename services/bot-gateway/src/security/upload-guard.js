import { fileTypeFromBuffer } from 'file-type';

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/**
 * Checks a byte count against the max allowed upload size.
 * @param {number} sizeBytes - size in bytes, either Telegram's claimed
 *   file_size (checked before downloading) or the actual downloaded
 *   buffer length (checked again after, in case the claim was wrong).
 * @returns {boolean} true if within the allowed limit.
 */
export function isSizeAllowed(sizeBytes) {
  return sizeBytes <= MAX_FILE_SIZE_BYTES;
}

/**
 * Sniffs a buffer's real content type via magic bytes — never trusts a
 * client-claimed MIME type.
 * @param {Buffer} buffer - downloaded file bytes.
 * @returns {Promise<{ext: string, mime: string}|undefined>} the detected
 *   type, or undefined if it couldn't be identified.
 */
export async function sniffFileType(buffer) {
  return fileTypeFromBuffer(buffer);
}

/**
 * Checks a sniffed file type against the MIME allowlist.
 * @param {{ext: string, mime: string}|undefined} fileType - result of
 *   sniffFileType, or undefined if the type couldn't be identified.
 * @returns {boolean} true if the type is allowed.
 */
export function isMimeTypeAllowed(fileType) {
  return fileType !== undefined && ALLOWED_MIME_TYPES.has(fileType.mime);
}
