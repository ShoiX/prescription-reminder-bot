import TelegramBot from 'node-telegram-bot-api';

/**
 * Creates the Telegram bot instance. Currently wires a plain echo handler
 * as a placeholder — real photo ingestion and confirmation-keyboard
 * handling land in later passes (see CLAUDE.md's Repository layout).
 * @param {string} token - Telegram bot token from BotFather.
 * @param {{error: Function}} logger - used to report failed sends instead of
 *   letting the rejection go unhandled and crash the process.
 * @returns {TelegramBot} the configured bot instance.
 */
export function createBot(token, logger) {
  const bot = new TelegramBot(token);

  bot.on('message', (msg) => {
    if (typeof msg.text !== 'string') {
      return;
    }
    bot.sendMessage(msg.chat.id, msg.text).catch((err) => {
      logger.error('send_message_failed', { chatId: msg.chat.id, errorMessage: err.message });
    });
  });

  return bot;
}
