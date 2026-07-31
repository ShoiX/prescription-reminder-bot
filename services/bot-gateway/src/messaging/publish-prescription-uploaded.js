import { randomUUID } from 'node:crypto';
import { ROUTING_KEYS } from '@prescription-bot/shared-schemas';

/**
 * Announces that a prescription image is stored and ready to be parsed.
 *
 * The event is a pointer, not a payload: it names the row and the S3
 * object, and carries no image bytes and no extracted text. parser-worker
 * reads what it needs from S3 and the database.
 * @param {object} params
 * @param {{publish: Function}} params.publisher - from shared-messaging.
 * @param {string} params.prescriptionId
 * @param {string} params.userId - internal user id.
 * @param {string} params.telegramId
 * @param {string} params.imageKey
 * @param {string} params.contentType - the sniffed image type; parser-worker
 *   passes it straight to the OCR endpoint, which requires `image/*`.
 * @returns {Promise<void>} resolves once the broker has confirmed the publish.
 */
export async function publishPrescriptionUploaded({
  publisher,
  prescriptionId,
  userId,
  telegramId,
  imageKey,
  contentType,
}) {
  await publisher.publish(ROUTING_KEYS.PRESCRIPTION_UPLOADED, {
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    prescriptionId,
    userId,
    telegramId,
    imageKey,
    contentType,
  });
}
