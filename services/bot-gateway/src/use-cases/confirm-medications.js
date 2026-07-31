import { withTransaction } from '@prescription-bot/shared-db';
import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { addDays, todayInTimezone } from '../dates/local-date.js';
import { formatSchedule } from '../formatting/format-schedule.js';

/**
 * Works out the last day of a course from its duration.
 *
 * A `days` duration is inclusive of the start date, so a 7-day course
 * beginning today ends six days later. `doses` and `ongoing` have no end
 * date: a dose count is a stopping rule for the scheduler, not a calendar
 * date, and inventing one here would end the course at the wrong time.
 * @param {object} schedule
 * @param {string} startsOn - 'YYYY-MM-DD'.
 * @returns {string|null} the end date, or null if open-ended.
 */
function endsOnFor(schedule, startsOn) {
  const duration = schedule.duration;
  if (duration?.kind === 'days') {
    return addDays(startsOn, duration.value - 1);
  }
  return null;
}

/**
 * Builds the handler for the save button — the only path in the entire
 * system that writes an active medication.
 *
 * Everything up to here has been a proposal. This is where the user's
 * explicit approval turns model output into rows, which is why the whole
 * write is one transaction gated on a status claim scoped to the user.
 * @param {object} params
 * @param {import('node-telegram-bot-api')} params.bot
 * @param {import('pg').Pool} params.pool
 * @param {object} params.prescriptions
 * @param {object} params.medications
 * @param {object} params.users
 * @param {{remove: Function}} params.imageStore
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {(params: {prescriptionId: string, userId: string, message: object}) => Promise<{saved: boolean, reason?: string}>}
 */
export function createConfirmMedications({
  bot,
  pool,
  prescriptions,
  medications: medicationsRepo,
  users,
  imageStore,
  logger,
}) {
  return async function confirmMedications({ prescriptionId, userId, message }) {
    const result = await withTransaction(pool, async (client) => {
      // Claiming the status inside the transaction makes one statement
      // serve as the ownership check, the state check, and the guard
      // against a double tap. A second tap matches zero rows and stops.
      const confirmed = await prescriptions.transitionStatus({
        id: prescriptionId,
        userId,
        from: PRESCRIPTION_STATUS.AWAITING_CONFIRMATION,
        to: PRESCRIPTION_STATUS.CONFIRMED,
        client,
      });

      if (!confirmed) {
        return null;
      }

      const parsed = confirmed.raw_extraction?.envelope?.medications ?? [];
      const selection = confirmed.raw_extraction?.selection ?? parsed.map((_, index) => index);
      const selected = selection.filter((index) => index >= 0 && index < parsed.length).map((index) => parsed[index]);

      if (selected.length === 0) {
        // Nothing to save, so the confirmation must not be recorded —
        // rolling back leaves the keyboard live for the user to pick
        // something.
        throw Object.assign(new Error('nothing selected'), { emptySelection: true });
      }

      const user = await users.findById({ id: userId, client });
      const startsOn = todayInTimezone(user.timezone);

      const rows = selected.map((medication) => ({
        medicine: medication.medicine,
        // The same rendering the user just read and approved, so the
        // stored instruction is exactly what they agreed to. The model's
        // envelope has no sig of its own.
        sig: formatSchedule(medication.schedule),
        // Stored verbatim: wall-clock times stay wall-clock, and are
        // resolved to UTC only when doses are materialized.
        schedule: medication.schedule,
        startsOn,
        endsOn: endsOnFor(medication.schedule, startsOn),
      }));

      const { count } = await medicationsRepo.createMany({
        client,
        userId,
        prescriptionId,
        rows,
      });

      return { imageKey: confirmed.image_key, count, rows };
    }).catch((error) => {
      if (error.emptySelection) {
        return { emptySelection: true };
      }
      throw error;
    });

    if (!result) {
      logger.info('confirmation_ignored', { prescriptionId });
      return { saved: false, reason: 'already_handled' };
    }

    if (result.emptySelection) {
      return { saved: false, reason: 'empty_selection' };
    }

    // Outside the transaction on purpose: a failed object delete must not
    // roll back medications the user has confirmed.
    await imageStore.remove({ imageKey: result.imageKey }).catch((err) => {
      logger.warn('image_delete_failed', { prescriptionId, errorMessage: err.message });
    });

    const summary = [
      `✅ Saved ${result.count} ${result.count === 1 ? 'medication' : 'medications'}.`,
      '',
      ...result.rows.map((row) => `• ${row.medicine} — ${row.sig}`),
    ].join('\n');

    await bot
      .editMessageText(summary, { chat_id: message.chat.id, message_id: message.message_id })
      .catch((err) => {
        logger.warn('confirmation_edit_failed', { prescriptionId, errorMessage: err.message });
      });

    logger.info('medications_confirmed', { prescriptionId, userId, medicationCount: result.count });
    return { saved: true };
  };
}
