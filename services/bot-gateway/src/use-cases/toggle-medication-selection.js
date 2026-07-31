import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { buildConfirmationKeyboard } from '../telegram/keyboards/confirmation.keyboard.js';
import { formatConfirmationMessage } from '../formatting/format-confirmation-message.js';

/**
 * Builds the handler for a per-medication toggle.
 *
 * The selection lives in `prescriptions.raw_extraction`, not in the
 * keyboard markup Telegram sends back. Telegram does echo what we sent,
 * but reading state from it would put the source of truth for "what the
 * user agreed to" on the client — one round trip away from being editable.
 * One small user-scoped update per tap is cheap and leaves an audit trail.
 * @param {object} params
 * @param {import('node-telegram-bot-api')} params.bot
 * @param {{findForUser: Function, transitionStatus: Function}} params.prescriptions
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {(params: {prescriptionId: string, userId: string, index: number, message: object}) => Promise<void>}
 */
export function createToggleMedicationSelection({ bot, prescriptions, logger }) {
  return async function toggleMedicationSelection({ prescriptionId, userId, index, message }) {
    const row = await prescriptions.findForUser({ id: prescriptionId, userId });

    if (!row || row.status !== PRESCRIPTION_STATUS.AWAITING_CONFIRMATION) {
      logger.info('toggle_ignored', { prescriptionId, status: row?.status });
      return;
    }

    const medications = row.raw_extraction?.envelope?.medications ?? [];

    // Bounds-checked against what is actually stored, before the index is
    // used for anything. The number in the callback data is client input.
    if (!Number.isInteger(index) || index < 0 || index >= medications.length) {
      logger.warn('toggle_index_out_of_range', { prescriptionId, callbackAction: 'toggle' });
      return;
    }

    const current = row.raw_extraction?.selection ?? medications.map((_, position) => position);
    const selection = current.includes(index)
      ? current.filter((position) => position !== index)
      : [...current, index].sort((a, b) => a - b);

    const updated = await prescriptions.transitionStatus({
      id: prescriptionId,
      userId,
      from: PRESCRIPTION_STATUS.AWAITING_CONFIRMATION,
      to: PRESCRIPTION_STATUS.AWAITING_CONFIRMATION,
      rawExtraction: { ...row.raw_extraction, selection },
    });

    if (!updated) {
      return;
    }

    await bot
      .editMessageText(formatConfirmationMessage({ medications, selection }), {
        chat_id: message.chat.id,
        message_id: message.message_id,
        ...buildConfirmationKeyboard({ prescriptionId, medications, selection }),
      })
      .catch((err) => {
        // Telegram rejects an edit that would not change anything; that is
        // harmless here and must not fail the tap.
        logger.warn('confirmation_edit_failed', { prescriptionId, errorMessage: err.message });
      });
  };
}
