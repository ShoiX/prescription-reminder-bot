import { ingestPrescriptionPhoto } from '../../use-cases/ingest-prescription-photo.js';
import { reply } from '../reply.js';

const ACCEPTED_MESSAGE =
  "Got your prescription photo — I'm reading it now. This can take up to 15 minutes " +
  "while the models warm up, and I'll message you when there's something to confirm.";

const REJECTION_MESSAGES = {
  rate_limited: "You're sending photos too quickly — please wait a moment and try again.",
  too_large: 'That image is too large. Please send a smaller photo (under 10 MB).',
  invalid_type: "I couldn't recognize that as a photo. Please send a JPEG, PNG, or WebP image.",
  processing_failed: 'Sorry, something went wrong processing that image. Please try again.',
};

/**
 * Handles an incoming Telegram photo message: downloads the largest
 * PhotoSize via the bot, runs it through the ingest use-case, and replies
 * with either an acknowledgement or a specific rejection reason.
 *
 * The download is a closure rather than something the use-case does
 * itself, which keeps the use-case free of the Telegram SDK and testable
 * without it.
 * @param {object} params
 * @param {import('node-telegram-bot-api')} params.bot
 * @param {object} params.msg
 * @param {{isAllowed: (key: string) => boolean}} params.rateLimiter
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @param {object} params.deps - users, prescriptions, imageStore, publisher.
 * @returns {Promise<void>}
 */
export async function handlePhotoMessage({ bot, msg, rateLimiter, logger, deps }) {
  const photoSize = msg.photo[msg.photo.length - 1];

  const downloadPhoto = async (fileId) => {
    const fileLink = await bot.getFileLink(fileId);
    const response = await fetch(fileLink);
    if (!response.ok) {
      throw new Error(`Telegram file download failed with status ${response.status}`);
    }
    return Buffer.from(await response.arrayBuffer());
  };

  const result = await ingestPrescriptionPhoto({
    telegramId: String(msg.from.id),
    photoSize,
    downloadPhoto,
    rateLimiter,
    logger,
    deps,
  });

  const text = result.ok ? ACCEPTED_MESSAGE : REJECTION_MESSAGES[result.reason];
  await reply({ bot, chatId: msg.chat.id, text, logger });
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
  await reply({
    bot,
    chatId: msg.chat.id,
    text: 'Please send your prescription as a photo (not a file) so I can process it.',
    logger,
  });
}
