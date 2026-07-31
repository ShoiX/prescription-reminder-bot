import { CALLBACK_ACTIONS, encodeCallbackData } from '../callback-data.js';

// The callback format carries a prescription id, but this action applies
// to the whole account rather than one prescription. Zero is used as the
// placeholder: it is a valid id shape but can never match a real
// BIGSERIAL row, and the handler ignores it for this action anyway.
const NO_PRESCRIPTION = '0';

/**
 * Builds the two-step `/delete_my_data` prompt.
 *
 * Deletion is irreversible, so the command itself only asks. A single
 * mistyped message should not be able to erase someone's medication
 * history — the tap is the actual instruction.
 * @returns {{text: string, options: object}} the message and its keyboard.
 */
export function getDeleteMyDataPrompt() {
  return {
    text: [
      '🗑️ This will permanently delete everything I hold about you:',
      '',
      '• every prescription photo',
      '• every medication and schedule you confirmed',
      '• every reminder queued for you',
      '',
      'This cannot be undone. Are you sure?',
    ].join('\n'),
    options: {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: '🗑️ Yes, delete everything',
              callback_data: encodeCallbackData({
                prescriptionId: NO_PRESCRIPTION,
                action: CALLBACK_ACTIONS.DELETE_DATA,
              }),
            },
          ],
        ],
      },
    },
  };
}
