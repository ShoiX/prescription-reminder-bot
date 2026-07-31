import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { buildConfirmationKeyboard } from '../telegram/keyboards/confirmation.keyboard.js';
import {
  PARSE_FAILED_MESSAGE,
  RETAKE_PHOTO_MESSAGE,
  formatConfirmationMessage,
} from '../formatting/format-confirmation-message.js';
import { reply } from '../telegram/reply.js';

/**
 * Which status transition each parse outcome claims before anything is
 * sent. Claiming first is what stops a redelivered `prescription.parsed`
 * from sending the user a second keyboard for the same prescription.
 */
const CLAIMS = {
  parsed: { from: PRESCRIPTION_STATUS.PARSED, to: PRESCRIPTION_STATUS.AWAITING_CONFIRMATION },
  no_sig_found: {
    from: PRESCRIPTION_STATUS.UNPARSEABLE,
    to: PRESCRIPTION_STATUS.UNPARSEABLE_NOTIFIED,
  },
  unreadable: {
    from: PRESCRIPTION_STATUS.UNPARSEABLE,
    to: PRESCRIPTION_STATUS.UNPARSEABLE_NOTIFIED,
  },
  failed: { from: PRESCRIPTION_STATUS.FAILED, to: PRESCRIPTION_STATUS.FAILED_NOTIFIED },
};

/**
 * Builds the handler for `prescription.parsed`: show the user either a
 * confirmation keyboard or a prompt to try again.
 *
 * Nothing is written to `medications` here. This is only the ask — the
 * human-in-the-loop rule means model output becomes an active medication
 * only when the user taps save.
 * @param {object} params
 * @param {import('node-telegram-bot-api')} params.bot
 * @param {{transitionStatus: Function}} params.prescriptions
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {(event: object) => Promise<void>}
 */
export function createPresentParseForConfirmation({ bot, prescriptions, logger }) {
  return async function presentParseForConfirmation(event) {
    const { prescriptionId, userId, telegramId, outcome } = event;
    const claim = CLAIMS[outcome];

    if (!claim) {
      logger.warn('unknown_parse_outcome', { prescriptionId, outcome });
      return;
    }

    const claimed = await prescriptions.transitionStatus({
      id: prescriptionId,
      userId,
      from: claim.from,
      to: claim.to,
    });

    if (!claimed) {
      logger.info('parse_already_presented', { prescriptionId, outcome, eventId: event.eventId });
      return;
    }

    try {
      if (outcome !== 'parsed') {
        await sendOrThrow({
          bot,
          chatId: telegramId,
          text: outcome === 'failed' ? PARSE_FAILED_MESSAGE : RETAKE_PHOTO_MESSAGE,
          logger,
        });
        return;
      }

      const medications = claimed.raw_extraction?.envelope?.medications ?? [];
      const selection = medications.map((_, index) => index);

      // The selection is recorded now, so the source of truth for "what
      // the user agreed to" is this row rather than the keyboard markup
      // Telegram echoes back to us.
      await prescriptions.transitionStatus({
        id: prescriptionId,
        userId,
        from: PRESCRIPTION_STATUS.AWAITING_CONFIRMATION,
        to: PRESCRIPTION_STATUS.AWAITING_CONFIRMATION,
        rawExtraction: { ...claimed.raw_extraction, selection },
      });

      await sendOrThrow({
        bot,
        chatId: telegramId,
        text: formatConfirmationMessage({ medications, selection }),
        logger,
        options: buildConfirmationKeyboard({ prescriptionId, medications, selection }),
      });

      logger.info('confirmation_requested', { prescriptionId, medicationCount: medications.length });
    } catch (error) {
      // Put the status back so the retry can present it again — otherwise
      // a transient Telegram failure would leave the user with no message
      // and the row looking as though they had already been asked.
      await prescriptions.transitionStatus({
        id: prescriptionId,
        userId,
        from: claim.to,
        to: claim.from,
      });
      throw error;
    }
  };
}

/**
 * Sends a message, turning a failure into a throw so the caller can roll
 * back. The shared `reply` helper deliberately swallows send failures,
 * which is right for fire-and-forget replies but wrong here.
 * @param {object} params
 * @returns {Promise<object>} the sent message.
 * @throws {Error} if Telegram rejected the send.
 */
async function sendOrThrow({ bot, chatId, text, logger, options }) {
  const sent = await reply({ bot, chatId, text, logger, options });
  if (!sent) {
    throw new Error('failed to send message to the user');
  }
  return sent;
}
