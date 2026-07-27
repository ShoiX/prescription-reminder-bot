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
 * Sniffs the buffer's real content type via magic bytes — never trusts a
 * client-claimed MIME type — and checks it against the allowlist.
 * @param {Buffer} buffer - downloaded file bytes.
 * @returns {Promise<boolean>} true if the detected type is allowed.
 */
export async function isMimeTypeAllowed(buffer) {
  const type = await fileTypeFromBuffer(buffer);
  return type !== undefined && ALLOWED_MIME_TYPES.has(type.mime);
}
