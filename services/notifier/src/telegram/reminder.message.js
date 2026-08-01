import { encodeStopMedicationData } from '@prescription-bot/shared-schemas';

/**
 * Builds the reminder message and its stop button.
 *
 * `sig` is used verbatim rather than re-rendered from the schedule: it is
 * already the exact wording the user read and approved on the confirmation
 * keyboard, so reformatting here would risk telling them something subtly
 * different from what they agreed to.
 *
 * The button is what makes open-ended reminders acceptable — a medication
 * with no end date reminds indefinitely, so every message carries its own
 * off switch rather than making the user hunt for one.
 * @param {{medicationId: string, medicine: string, sig: string}} medication
 * @returns {{text: string, options: object}}
 */
export function buildReminderMessage({ medicationId, medicine, sig }) {
  return {
    text: ['💊 Time for your medication', '', medicine, sig].join('\n'),
    options: {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: '🛑 Stop reminders for this',
              callback_data: encodeStopMedicationData({ medicationId }),
            },
          ],
        ],
      },
    },
  };
}
