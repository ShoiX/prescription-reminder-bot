import { consume, QUEUES } from '@prescription-bot/shared-messaging';
import { prescriptionParsedSchema } from '@prescription-bot/shared-schemas';

/**
 * Subscribes to `prescription.parsed` and shows the user the result.
 *
 * bot-gateway both serves the webhook and consumes this queue. That is
 * deliberate: it owns every outbound Telegram message, so the alternative
 * would be a second service that also holds the bot token.
 * @param {object} params
 * @param {{getChannel: Function, onReconnect: Function}} params.connection
 * @param {(event: object) => Promise<void>} params.presentParseForConfirmation
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {Promise<{stop: Function}>}
 */
export function consumePrescriptionParsed({ connection, presentParseForConfirmation, logger }) {
  return consume({
    connection,
    queue: QUEUES.BOT_GATEWAY_PRESCRIPTION_PARSED,
    schema: prescriptionParsedSchema,
    handler: presentParseForConfirmation,
    logger,
    prefetch: 1,
  });
}
