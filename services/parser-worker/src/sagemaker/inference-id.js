/**
 * The two inference hops a prescription goes through, in order.
 */
export const HOPS = Object.freeze({ OCR: 'ocr', SIG: 'sig' });

// Anchored, and deliberately narrow: only ids this service minted should
// ever be accepted back from a notification.
const INFERENCE_ID_PATTERN = /^rx-(\d{1,19})-(ocr|sig)$/;

/**
 * Builds the `InferenceId` for one hop of one prescription.
 *
 * SageMaker's async API gives us exactly one client-supplied field to
 * correlate a result with its request, and results arrive minutes later in
 * a different process from the one that made the call. Encoding the
 * prescription id into it means correlation needs no lookup table and no
 * in-memory state — the notification itself says which row it belongs to.
 *
 * At most 26 characters with a 19-digit id, well inside SageMaker's
 * 64-character limit.
 * @param {{prescriptionId: string, hop: string}} params
 * @returns {string} e.g. 'rx-123-ocr'.
 */
export function encodeInferenceId({ prescriptionId, hop }) {
  return `rx-${prescriptionId}-${hop}`;
}

/**
 * Recovers the prescription and hop from an `InferenceId`.
 *
 * Returns null rather than throwing for anything that doesn't match: a
 * notification carrying an unrecognised id is a manual invocation, a
 * leftover from another environment, or an attempt to steer this worker,
 * and all three should be rejected the same way.
 * @param {string} inferenceId - the id from a SageMaker notification.
 * @returns {{prescriptionId: string, hop: string}|null}
 */
export function decodeInferenceId(inferenceId) {
  const match = INFERENCE_ID_PATTERN.exec(inferenceId ?? '');
  if (!match) {
    return null;
  }
  return { prescriptionId: match[1], hop: match[2] };
}
