import { IN_FLIGHT_STATUSES, PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';

/**
 * Builds the sweep that ends prescriptions whose result never arrived.
 *
 * This exists because the pipeline stores no pointer to an in-flight
 * inference's output — correlation lives entirely in the notification. So
 * if a notification is lost (queue retention lapsing, a purged dead-letter
 * queue, a message deleted while debugging), nothing would ever advance
 * the row and the user would wait forever with no answer. The sweep turns
 * that silence into a "please send it again", which the user can act on.
 *
 * The threshold is generous relative to a 1–3 minute cold start plus a
 * couple of polling intervals, so a merely slow inference is never cut off.
 * @param {object} params
 * @param {{findStale: Function}} params.prescriptions
 * @param {Function} params.failParse
 * @param {number} params.staleAfterMs
 * @param {{info: Function, warn: Function}} params.logger
 * @returns {() => Promise<void>}
 */
export function createSweepStaleParses({ prescriptions, failParse, staleAfterMs, logger }) {
  return async function sweepStaleParses() {
    const stale = await prescriptions.findStale({
      statuses: [...IN_FLIGHT_STATUSES],
      olderThanMs: staleAfterMs,
    });

    if (stale.length === 0) {
      return;
    }

    logger.warn('stale_parses_found', { medicationCount: stale.length });

    for (const row of stale) {
      await failParse({
        prescriptionId: row.id,
        from: row.status,
        stage: row.status === PRESCRIPTION_STATUS.OCR_REQUESTED ? 'ocr' : 'sig',
        code: 'timed_out',
      });
    }
  };
}
