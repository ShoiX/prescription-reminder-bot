import { withTransaction } from '@prescription-bot/shared-db';

const DELETED_MESSAGE =
  '🗑️ Done — every prescription, medication, and photo of yours has been deleted. ' +
  'Send a new photo any time to start over.';

/**
 * Builds the `/delete_my_data` action.
 *
 * Deletion runs in one transaction in foreign-key order (doses →
 * medications → prescriptions → users), so a failure part-way through
 * leaves the user's data intact rather than half-erased. Every statement
 * is scoped by `user_id`.
 *
 * The S3 objects are removed after the commit. Doing it inside the
 * transaction would mean a database failure could still leave the images
 * gone, which is the worse of the two inconsistencies — and the bucket's
 * lifecycle rule eventually removes anything a failed delete leaves behind.
 * @param {object} params
 * @param {import('node-telegram-bot-api')} params.bot
 * @param {import('pg').Pool} params.pool
 * @param {object} params.users
 * @param {object} params.prescriptions
 * @param {object} params.medications
 * @param {object} params.doses
 * @param {{removeUserPrefix: Function}} params.imageStore
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {(params: {userId: string, message: object}) => Promise<void>}
 */
export function createDeleteUserData({
  bot,
  pool,
  users,
  prescriptions,
  medications,
  doses,
  imageStore,
  logger,
}) {
  return async function deleteUserData({ userId, message }) {
    await withTransaction(pool, async (client) => {
      await doses.deleteAllForUser({ userId, client });
      await medications.deleteAllForUser({ userId, client });
      await prescriptions.deleteAllForUser({ userId, client });
      await users.deleteById({ id: userId, client });
    });

    await imageStore.removeUserPrefix({ userId }).catch((err) => {
      logger.error('user_image_delete_failed', { userId, errorMessage: err.message });
    });

    logger.info('user_data_deleted', { userId });

    await bot
      .editMessageText(DELETED_MESSAGE, {
        chat_id: message.chat.id,
        message_id: message.message_id,
      })
      .catch((err) => {
        logger.warn('confirmation_edit_failed', { userId, errorMessage: err.message });
      });
  };
}
