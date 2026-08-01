import { randomUUID } from 'node:crypto';
import { ROUTING_KEYS } from '@prescription-bot/shared-schemas';

/**
 * Builds the publisher for `reminder.due`.
 *
 * A pointer, not a payload: the event names the dose and its medication and
 * nothing else. The medicine and its instructions stay in the database, so
 * no medical content reaches the broker, its dead-letter queues, or the
 * management UI — and the notifier has to read them back through a
 * user-scoped query, which puts the authorization rule on this path too.
 * @param {{publisher: {publish: Function}}} params
 * @returns {(dose: object) => Promise<void>}
 */
export function createPublishReminderDue({ publisher }) {
  return async function publishReminderDue(dose) {
    await publisher.publish(ROUTING_KEYS.REMINDER_DUE, {
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      prescriptionId: String(dose.prescription_id),
      userId: String(dose.user_id),
      telegramId: String(dose.telegram_id),
      doseId: String(dose.dose_id),
      medicationId: String(dose.medication_id),
    });
  };
}
