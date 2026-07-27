import { ingestPrescriptionPhoto } from '../../use-cases/ingest-prescription-photo.js';

const REJECTION_MESSAGES = {
  rate_limited: "You're sending photos too quickly — please wait a moment and try again.",
  too_large: 'That image is too large. Please send a smaller photo (under 10 MB).',
  invalid_type: "I couldn't recognize that as a photo. Please send a JPEG, PNG, or WebP image.",
  processing_failed: 'Sorry, something went wrong processing that image. Please try again.',
};

async function reply(bot, chatId, text, logger) {
  await bot.sendMessage(chatId, text).catch((err) => {
    logger.error('send_message_failed', { chatId, errorMessage: err.message });
  });
}

/**
 * Handles an incoming Telegram photo message: downloads the largest
 * PhotoSize via the bot, runs it through the ingest use-case, and replies
 * with either a processing acknowledgement or a specific rejection reason.
 * @param {{
 *   bot: import('node-telegram-bot-api'),
 *   msg: object,
 *   rateLimiter: {isAllowed: (key: string) => boolean},
 *   logger: {info: Function, warn: Function, error: Function},
 * }} params
 * @returns {Promise<void>}
 */
export async function handlePhotoMessage({ bot, msg, rateLimiter, logger }) {
  const photoSize = msg.photo[msg.photo.length - 1];
  const userId = msg.from.id;

  const downloadPhoto = async (fileId) => {
    const fileLink = await bot.getFileLink(fileId);
    const response = await fetch(fileLink);
    if (!response.ok) {
      throw new Error(`Telegram file download failed with status ${response.status}`);
    }
    return Buffer.from(await response.arrayBuffer());
  };

  const result = await ingestPrescriptionPhoto({ userId, photoSize, downloadPhoto, rateLimiter, logger });

  const replyText = result.ok
    ? "Got your prescription photo! I'm processing it now — I'll message you when it's ready to confirm."
    : REJECTION_MESSAGES[result.reason];

  await reply(bot, msg.chat.id, replyText, logger);
}

/**
 * Handles an incoming Telegram document message. Only native photo
 * uploads are accepted (Telegram always re-compresses those, keeping MIME
 * validation simple and predictable) — documents are rejected with
 * guidance instead of being processed.
 * @param {{bot: import('node-telegram-bot-api'), msg: object, logger: object}} params
 * @returns {Promise<void>}
 */
export async function handleDocumentMessage({ bot, msg, logger }) {
  await reply(bot, msg.chat.id, 'Please send your prescription as a photo (not a file) so I can process it.', logger);
}
