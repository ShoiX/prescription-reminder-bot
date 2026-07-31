import { randomUUID } from 'node:crypto';
import { ROUTING_KEYS } from '@prescription-bot/shared-schemas';

/**
 * Builds the publisher for `prescription.parsed`.
 *
 * The event names the row and the outcome and nothing else — the parsed
 * medications stay in `prescriptions.raw_extraction`, so no extracted
 * medical text ever enters the broker, its dead-letter queues, or its
 * management UI. bot-gateway reads them back through a user-scoped
 * repository call, which means the authorization rule covers this path too.
 * @param {{publisher: {publish: Function}}} params
 * @returns {(params: {row: object, outcome: string}) => Promise<void>}
 */
export function createPublishPrescriptionParsed({ publisher }) {
  return async function publishParsed({ row, outcome }) {
    await publisher.publish(ROUTING_KEYS.PRESCRIPTION_PARSED, {
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      prescriptionId: String(row.id),
      userId: String(row.user_id),
      telegramId: String(row.telegram_id),
      outcome,
    });
  };
}
