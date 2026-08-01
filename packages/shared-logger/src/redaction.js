/**
 * Field names every service is allowed to log unredacted. Deny-by-default:
 * a new field must be added here explicitly before it can appear in logs —
 * this is what keeps extracted OCR text, image bytes, and raw model output
 * out of logs by construction rather than by remembering to scrub them.
 *
 * Everything here must be a **primitive**. Redaction is shallow: an object
 * passed under an allowlisted key passes through whole, taking any nested
 * field with it.
 *
 * Deliberately NOT allowlisted, and not to be added later:
 * - `failureReason` — SageMaker error notifications carry a
 *   container-emitted string that can echo the request or the model's
 *   output. Log `endpointName` and `inferenceId`; read the reason in
 *   CloudWatch.
 * - `reason` — the free text on a `no_sig_found` / `unreadable` envelope is
 *   model-generated and can quote the prescription. It belongs in
 *   `raw_extraction`, never in a log line.
 * - `rawText`, `medications`, `medicine`, `schedule`, `envelope` — the
 *   extracted content itself.
 *
 * One trap worth naming: `errorMessage` *is* allowlisted, and a raw
 * `err.message` from `JSON.parse` or from zod quotes the value that failed.
 * In any path handling model output, pass a fixed code instead
 * (`'model_output_invalid_json'`, `'model_output_schema_invalid'`).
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
  // Messaging: routing and delivery metadata, all compile-time constants
  // or ids we generate.
  'eventId',
  'routingKey',
  'queue',
  'attempt',
  'messageId',
  'outcome',
  // SageMaker: endpoint names are constants, and an inference id is built
  // only from our own BIGSERIAL plus a fixed hop name.
  'endpointName',
  'inferenceId',
  // S3: bucket names are constants; object keys contain only our own ids.
  'objectKey',
  'bucket',
  // Telegram: a closed set of button actions.
  'callbackAction',
  // A count is a cardinality, not content.
  'medicationCount',
  'materialized',
  'reminded',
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
