/**
 * Sends a message, logging rather than throwing if Telegram rejects it.
 *
 * A send can legitimately fail (the user blocked the bot, giving a 403),
 * and that must not take down the handler that was doing real work — nor
 * become an unhandled rejection.
 * @param {object} params
 * @param {import('node-telegram-bot-api')} params.bot
 * @param {number|string} params.chatId
 * @param {string} params.text
 * @param {{error: Function}} params.logger
 * @param {object} [params.options] - extra Telegram sendMessage options.
 * @returns {Promise<object|null>} the sent message, or null if it failed.
 */
export async function reply({ bot, chatId, text, logger, options }) {
  try {
    // Only pass options when there are any, so a plain reply is a plain
    // two-argument send rather than one with a trailing undefined.
    return options
      ? await bot.sendMessage(chatId, text, options)
      : await bot.sendMessage(chatId, text);
  } catch (err) {
    logger.error('send_message_failed', { chatId, errorMessage: err.message });
    return null;
  }
}
