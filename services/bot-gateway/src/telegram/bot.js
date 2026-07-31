import TelegramBot from 'node-telegram-bot-api';
import { createRateLimiter } from '../security/rate-limiter.js';
import { handleCommandMessage } from './handlers/command.handler.js';
import { handleDocumentMessage, handlePhotoMessage } from './handlers/photo.handler.js';
import { createCallbackHandler } from './handlers/callback.handler.js';

const PHOTO_RATE_LIMIT = { maxRequests: 5, windowMs: 60_000 };

/**
 * Creates the Telegram bot and wires the main user experience: /start
 * shows a short disclaimer, photos are validated and ingested (see
 * use-cases/ingest-prescription-photo.js), documents are rejected with
 * guidance to resend as a photo, and any other text gets a short hint.
 *
 * Every async path carries a `.catch` because these handlers are invoked
 * fire-and-forget by the SDK's event emitter — an unhandled rejection here
 * takes down the process.
 * @param {object} params
 * @param {string} params.token - Telegram bot token from BotFather.
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @param {object} params.deps - users, prescriptions, imageStore, publisher.
 * @returns {TelegramBot} the configured bot instance.
 */
export function createBot({ token, logger, deps }) {
  const bot = new TelegramBot(token);
  const photoRateLimiter = createRateLimiter(PHOTO_RATE_LIMIT);

  bot.on('message', (msg) => {
    // Prescriptions are personal; there is no sensible group behaviour for
    // this bot. Ignoring non-private chats also makes chatId === telegramId
    // an invariant rather than an assumption the rest of the code makes.
    if (msg.chat?.type !== 'private') {
      return;
    }

    if (Array.isArray(msg.photo) && msg.photo.length > 0) {
      handlePhotoMessage({ bot, msg, rateLimiter: photoRateLimiter, logger, deps }).catch((err) => {
        logger.error('photo_handler_failed', { telegramId: msg.from?.id, errorMessage: err.message });
      });
      return;
    }

    if (msg.document) {
      handleDocumentMessage({ bot, msg, logger }).catch((err) => {
        logger.error('document_handler_failed', { telegramId: msg.from?.id, errorMessage: err.message });
      });
      return;
    }

    if (typeof msg.text !== 'string') {
      return;
    }

    handleCommandMessage({ bot, msg, logger, deps }).catch((err) => {
      logger.error('command_handler_failed', { telegramId: msg.from?.id, errorMessage: err.message });
    });
  });

  const handleCallbackQuery = createCallbackHandler({ bot, deps, logger });

  bot.on('callback_query', (query) => {
    handleCallbackQuery(query).catch((err) => {
      logger.error('callback_handler_failed', {
        telegramId: query.from?.id,
        errorMessage: err.message,
      });
      // The tap must still be answered, or the user's client keeps
      // showing a spinner on the button indefinitely.
      bot.answerCallbackQuery(query.id).catch(() => {});
    });
  });

  return bot;
}
