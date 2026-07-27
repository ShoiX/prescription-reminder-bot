import TelegramBot from 'node-telegram-bot-api';
import { createRateLimiter } from '../security/rate-limiter.js';
import { getCommandReply } from './handlers/command.handler.js';
import { handleDocumentMessage, handlePhotoMessage } from './handlers/photo.handler.js';

const PHOTO_RATE_LIMIT = { maxRequests: 5, windowMs: 60_000 };

/**
 * Creates the Telegram bot instance and wires the main user experience:
 * /start shows a short disclaimer, photos are validated and ingested (see
 * use-cases/ingest-prescription-photo.js), documents are rejected with
 * guidance to resend as a photo, and any other text gets a short hint.
 * @param {string} token - Telegram bot token from BotFather.
 * @param {{info: Function, warn: Function, error: Function}} logger - used
 *   to report failed sends/handler errors instead of letting a rejection
 *   go unhandled and crash the process.
 * @returns {TelegramBot} the configured bot instance.
 */
export function createBot(token, logger) {
  const bot = new TelegramBot(token);
  const photoRateLimiter = createRateLimiter(PHOTO_RATE_LIMIT);

  bot.on('message', (msg) => {
    if (Array.isArray(msg.photo) && msg.photo.length > 0) {
      handlePhotoMessage({ bot, msg, rateLimiter: photoRateLimiter, logger }).catch((err) => {
        logger.error('photo_handler_failed', { userId: msg.from?.id, errorMessage: err.message });
      });
      return;
    }

    if (msg.document) {
      handleDocumentMessage({ bot, msg, logger }).catch((err) => {
        logger.error('document_handler_failed', { userId: msg.from?.id, errorMessage: err.message });
      });
      return;
    }

    if (typeof msg.text !== 'string') {
      return;
    }

    const commandReply = msg.text.startsWith('/') ? getCommandReply(msg.text) : null;
    const replyText = commandReply ?? 'Send me a photo of your prescription to get started.';

    bot.sendMessage(msg.chat.id, replyText).catch((err) => {
      logger.error('send_message_failed', { chatId: msg.chat.id, errorMessage: err.message });
    });
  });

  return bot;
}
