import { buildReminderMessage } from '../telegram/reminder.message.js';

// Telegram returns 403 when the user has blocked the bot or deleted the
// chat. Retrying that is pointless — it will fail identically five more
// times and then dead-letter anyway, just noisier and later.
const isPermanentlyUndeliverable = (error) =>
  error?.response?.statusCode === 403 || /blocked|deactivated|chat not found/i.test(error?.message ?? '');

/**
 * Builds the handler for `reminder.due`: look up what to say, then say it.
 *
 * The event is a pointer, so the medicine and instructions are read here
 * through a user-scoped query. That is also the authorization check — the
 * event names a dose but proves nothing about who owns it.
 * @param {object} params
 * @param {import('node-telegram-bot-api')} params.bot
 * @param {{findForUser: Function}} params.reminders
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {(event: object) => Promise<void>}
 */
export function createSendReminder({ bot, reminders, logger }) {
  return async function sendReminder(event) {
    const { doseId, userId, telegramId, medicationId } = event;

    const medication = await reminders.findForUser({ doseId, userId });

    if (!medication) {
      // Not this user's dose, or the medication was stopped between the
      // scheduler claiming the dose and this handler running. Either way
      // there is nothing to send and nothing to retry.
      logger.info('reminder_skipped', { doseId, medicationId, userId });
      return;
    }

    try {
      // Repository rows are snake_case; the message builder is not a
      // database concern, so the mapping happens here at the boundary.
      const { text, options } = buildReminderMessage({
        medicationId: medication.medication_id,
        medicine: medication.medicine,
        sig: medication.sig,
      });
      await bot.sendMessage(telegramId, text, options);
    } catch (error) {
      if (isPermanentlyUndeliverable(error)) {
        // Marked terminal so the consumer dead-letters it immediately
        // instead of working through the whole retry ladder.
        throw Object.assign(new Error('reminder recipient is unreachable'), { terminal: true });
      }
      // Anything else may succeed later; rethrowing engages the retry
      // ladder. The message text is deliberately not attached — the
      // medicine and its instructions must never reach a log line.
      throw new Error('failed to send reminder');
    }

    logger.info('reminder_sent', { doseId, medicationId, userId });
  };
}
