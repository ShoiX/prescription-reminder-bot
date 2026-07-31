import { CALLBACK_ACTIONS, encodeCallbackData } from '../callback-data.js';

// Telegram button labels are truncated harshly on narrow screens; the full
// name and schedule are in the message body above the keyboard anyway.
const MAX_LABEL_LENGTH = 28;

/**
 * Shortens a medicine name for a button label.
 * @param {string} medicine
 * @returns {string}
 */
const truncate = (medicine) =>
  medicine.length <= MAX_LABEL_LENGTH ? medicine : `${medicine.slice(0, MAX_LABEL_LENGTH - 1)}…`;

/**
 * Builds the inline keyboard the user confirms a parse with.
 *
 * One toggle per medication, all selected by default. A single
 * all-or-nothing button would force someone with one misread drug among
 * several to discard the ones that were read correctly, so the choice is
 * per medication.
 * @param {object} params
 * @param {string} params.prescriptionId
 * @param {Array<{medicine: string}>} params.medications
 * @param {number[]} params.selection - indices currently selected.
 * @returns {{reply_markup: {inline_keyboard: object[][]}}} Telegram markup.
 */
export function buildConfirmationKeyboard({ prescriptionId, medications, selection }) {
  const toggles = medications.map((medication, index) => [
    {
      text: `${selection.includes(index) ? '☑️' : '⬜'} ${index + 1}. ${truncate(medication.medicine)}`,
      callback_data: encodeCallbackData({
        prescriptionId,
        action: CALLBACK_ACTIONS.TOGGLE,
        index,
      }),
    },
  ]);

  const saveLabel =
    selection.length === 0 ? '✅ Nothing selected' : `✅ Save ${selection.length} selected`;

  return {
    reply_markup: {
      inline_keyboard: [
        ...toggles,
        [
          {
            text: saveLabel,
            callback_data: encodeCallbackData({ prescriptionId, action: CALLBACK_ACTIONS.SAVE }),
          },
          {
            text: '❌ Discard',
            callback_data: encodeCallbackData({ prescriptionId, action: CALLBACK_ACTIONS.DISCARD }),
          },
        ],
      ],
    },
  };
}
