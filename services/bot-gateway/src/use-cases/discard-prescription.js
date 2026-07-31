import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';

const DISCARDED_MESSAGE = 'Discarded — nothing was saved. Send another photo whenever you like.';

/**
 * Builds the handler for the discard button.
 *
 * Discarding deletes the stored image immediately. There is no reason to
 * keep a prescription photo the user has explicitly rejected, and the
 * "deleted on confirmation or after a TTL" requirement applies just as
 * much to a parse they turned down.
 * @param {object} params
 * @param {import('node-telegram-bot-api')} params.bot
 * @param {{transitionStatus: Function}} params.prescriptions
 * @param {{remove: Function}} params.imageStore
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {(params: {prescriptionId: string, userId: string, message: object}) => Promise<void>}
 */
export function createDiscardPrescription({ bot, prescriptions, imageStore, logger }) {
  return async function discardPrescription({ prescriptionId, userId, message }) {
    const discarded = await prescriptions.transitionStatus({
      id: prescriptionId,
      userId,
      from: PRESCRIPTION_STATUS.AWAITING_CONFIRMATION,
      to: PRESCRIPTION_STATUS.DISCARDED,
    });

    if (!discarded) {
      logger.info('discard_ignored', { prescriptionId });
      return;
    }

    await imageStore.remove({ imageKey: discarded.image_key }).catch((err) => {
      // Best-effort: the user's decision stands whether or not the object
      // deletes cleanly, and the bucket lifecycle rule is the backstop.
      logger.warn('image_delete_failed', { prescriptionId, errorMessage: err.message });
    });

    await bot
      .editMessageText(DISCARDED_MESSAGE, {
        chat_id: message.chat.id,
        message_id: message.message_id,
      })
      .catch((err) => {
        logger.warn('confirmation_edit_failed', { prescriptionId, errorMessage: err.message });
      });

    logger.info('prescription_discarded', { prescriptionId });
  };
}
