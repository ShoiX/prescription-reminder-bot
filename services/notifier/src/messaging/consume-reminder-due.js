import { consume, QUEUES } from '@prescription-bot/shared-messaging';
import { reminderDueSchema } from '@prescription-bot/shared-schemas';

/**
 * Subscribes to `reminder.due` and sends each reminder.
 *
 * Prefetch stays at 1: reminders are low-volume and ordering by
 * `scheduled_at` is more useful than throughput, so there is nothing to
 * gain from working several at once.
 * @param {object} params
 * @param {{getChannel: Function, onReconnect: Function}} params.connection
 * @param {(event: object) => Promise<void>} params.sendReminder
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {Promise<{stop: Function}>}
 */
export function consumeReminderDue({ connection, sendReminder, logger }) {
  return consume({
    connection,
    queue: QUEUES.NOTIFIER_REMINDER_DUE,
    schema: reminderDueSchema,
    handler: sendReminder,
    logger,
    prefetch: 1,
  });
}
