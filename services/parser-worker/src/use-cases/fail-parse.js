import { IN_FLIGHT_STATUSES, PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';

/**
 * Builds the "this prescription is not going to parse" path.
 *
 * `failed` is terminal by design. The prescription is never re-driven; the
 * user is asked to send the photo again, which creates a fresh row with a
 * fresh id. That keeps inference ids unique across attempts and keeps the
 * state machine acyclic — and it is honest, because a failed invocation
 * usually means this particular image is the problem.
 * @param {object} params
 * @param {{transitionStatus: Function}} params.prescriptions
 * @param {Function} params.publishParsed
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {(params: {prescriptionId: string, from?: string, stage: string, code: string}) => Promise<void>}
 */
export function createFailParse({ prescriptions, publishParsed, logger }) {
  return async function failParse({ prescriptionId, from, stage, code }) {
    const merge = { failedAt: new Date().toISOString(), failure: { stage, code } };

    // When the caller knows which status the row should be in, try only
    // that one. The sweep doesn't always know, so it falls back to trying
    // each in-flight status in turn; at most one can match.
    const candidates = from ? [from] : IN_FLIGHT_STATUSES;

    for (const candidate of candidates) {
      const claimed = await prescriptions.transitionStatus({
        id: prescriptionId,
        from: candidate,
        to: PRESCRIPTION_STATUS.FAILED,
        merge,
      });

      if (claimed) {
        logger.warn('prescription_parse_failed', { prescriptionId, outcome: code });
        await publishParsed({ row: claimed, outcome: 'failed' });
        return;
      }
    }

    logger.info('prescription_parse_failure_ignored', { prescriptionId });
  };
}
