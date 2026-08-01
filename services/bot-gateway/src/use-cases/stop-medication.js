import { withTransaction } from '@prescription-bot/shared-db';

const STOPPED_MESSAGE = (medicine) =>
  `🛑 Stopped reminders for ${medicine}. Your history is kept — send a new photo any time.`;

/**
 * Builds the handler for the stop button on a reminder.
 *
 * Deactivates rather than deletes: the medication row and every dose
 * already sent stay as history, and the scheduler's `WHERE active` filter
 * stops materializing new ones. Only *future* pending doses are removed.
 * @param {object} params
 * @param {import('node-telegram-bot-api')} params.bot
 * @param {import('pg').Pool} params.pool
 * @param {{stop: Function}} params.medications
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {(params: {medicationId: string, userId: string, message: object}) => Promise<void>}
 */
export function createStopMedication({ bot, pool, medications, logger }) {
  return async function stopMedication({ medicationId, userId, message }) {
    const stopped = await withTransaction(pool, (client) =>
      medications.stop({ medicationId, userId, client }),
    );

    if (!stopped) {
      // Not this user's medication, or already stopped by an earlier tap.
      // Both are no-ops, and neither is worth telling the user apart —
      // confirming "that isn't yours" would leak that it exists.
      logger.info('stop_medication_ignored', { medicationId, userId });
      return;
    }

    await bot
      .editMessageText(STOPPED_MESSAGE(stopped.medicine), {
        chat_id: message.chat.id,
        message_id: message.message_id,
      })
      .catch((err) => {
        logger.warn('reminder_edit_failed', { medicationId, errorMessage: err.message });
      });

    logger.info('medication_stopped', { medicationId, userId });
  };
}
