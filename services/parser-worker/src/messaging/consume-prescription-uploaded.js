import { consume, QUEUES } from '@prescription-bot/shared-messaging';
import { prescriptionUploadedSchema } from '@prescription-bot/shared-schemas';

/**
 * Subscribes to `prescription.uploaded` and starts the OCR hop for each.
 *
 * Prefetch stays at 1: both endpoints allow a single concurrent
 * invocation, so pulling more events off the queue than can be worked on
 * would only move the queue into this process.
 * @param {object} params
 * @param {{getChannel: Function, onReconnect: Function}} params.connection
 * @param {(event: object) => Promise<void>} params.startOcr
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {Promise<{stop: Function}>}
 */
export function consumePrescriptionUploaded({ connection, startOcr, logger }) {
  return consume({
    connection,
    queue: QUEUES.PARSER_WORKER_PRESCRIPTION_UPLOADED,
    schema: prescriptionUploadedSchema,
    handler: startOcr,
    logger,
    prefetch: 1,
  });
}
