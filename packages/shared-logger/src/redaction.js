/**
 * Field names every service is allowed to log unredacted. Deny-by-default:
 * a new field must be added here explicitly before it can appear in logs —
 * this is what keeps extracted OCR text, image bytes, and raw model output
 * out of logs by construction rather than by remembering to scrub them.
 * @type {Set<string>}
 */
export const DEFAULT_ALLOWLIST = new Set([
  'service',
  'userId',
  'telegramId',
  'chatId',
  'prescriptionId',
  'medicationId',
  'doseId',
  'imageKey',
  'sizeBytes',
  'status',
  'httpStatus',
  'route',
  'durationMs',
  'errorMessage',
]);

/**
 * Replaces every field not present in `allowlist` with '[redacted]'.
 * @param {Record<string, unknown>} fields - structured log fields to filter.
 * @param {Set<string>} [allowlist] - field names allowed to pass through unredacted.
 * @returns {Record<string, unknown>} a new object with disallowed values redacted.
 */
export function redactFields(fields, allowlist = DEFAULT_ALLOWLIST) {
  const redacted = {};
  for (const [key, value] of Object.entries(fields)) {
    redacted[key] = allowlist.has(key) ? value : '[redacted]';
  }
  return redacted;
}
