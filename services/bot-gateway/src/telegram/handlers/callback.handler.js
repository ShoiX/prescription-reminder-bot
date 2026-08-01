import { CALLBACK_ACTIONS, decodeCallbackData } from '../callback-data.js';

/**
 * Builds the handler for every inline-keyboard tap.
 *
 * Two rules run through all of it. First, `answerCallbackQuery` is called
 * on every path including rejections — skip it and the user's client spins
 * on the button forever. Second, the callback data is treated purely as a
 * request: it names a prescription and an action, and proves nothing about
 * who owns that prescription. The user id used for scoping comes from
 * `query.from.id` (which Telegram authenticates), resolved to an internal
 * id, and every use-case re-scopes its write with it.
 * @param {object} params
 * @param {import('node-telegram-bot-api')} params.bot
 * @param {object} params.deps - users repository plus the confirmation use cases.
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {(query: object) => Promise<void>}
 */
export function createCallbackHandler({ bot, deps, logger }) {
  /**
   * Closes the loading state on the tapped button.
   * @param {string} id - the callback query id.
   * @param {string} [text] - optional toast shown to the user.
   * @returns {Promise<void>}
   */
  const answer = async (id, text) => {
    // Only pass options when there are any, so a plain acknowledgement is
    // a plain one-argument call rather than one with a trailing undefined.
    const sending = text ? bot.answerCallbackQuery(id, { text }) : bot.answerCallbackQuery(id);

    await sending.catch((err) => {
      logger.warn('answer_callback_failed', { errorMessage: err.message });
    });
  };

  return async function handleCallbackQuery(query) {
    const parsed = decodeCallbackData(query.data);

    if (!parsed) {
      logger.warn('callback_data_malformed', { telegramId: query.from?.id });
      await answer(query.id);
      return;
    }

    // Resolved from the authenticated sender, never from the callback
    // payload — this is the id every repository call is scoped by.
    const user = await deps.users.ensure({
      telegramId: String(query.from.id),
      timezone: deps.defaultTimezone,
    });

    const context = {
      prescriptionId: parsed.prescriptionId,
      userId: user.id,
      message: query.message,
    };

    logger.info('callback_received', {
      prescriptionId: parsed.prescriptionId,
      userId: user.id,
      callbackAction: parsed.action,
    });

    switch (parsed.action) {
      case CALLBACK_ACTIONS.TOGGLE:
        await deps.toggleMedicationSelection({ ...context, index: parsed.index });
        await answer(query.id);
        return;

      case CALLBACK_ACTIONS.SAVE: {
        const result = await deps.confirmMedications(context);
        await answer(
          query.id,
          result.reason === 'empty_selection' ? 'Select at least one medication first.' : undefined,
        );
        return;
      }

      case CALLBACK_ACTIONS.DISCARD:
        await deps.discardPrescription(context);
        await answer(query.id);
        return;

      case CALLBACK_ACTIONS.STOP_MEDICATION:
        // Carries a medication id rather than a prescription id, so it
        // takes the id from its own field instead of `context`.
        await deps.stopMedication({
          medicationId: parsed.medicationId,
          userId: user.id,
          message: query.message,
        });
        await answer(query.id);
        return;

      case CALLBACK_ACTIONS.DELETE_DATA:
        await deps.deleteUserData({ userId: user.id, message: query.message });
        await answer(query.id);
        return;

      default:
        await answer(query.id);
    }
  };
}
