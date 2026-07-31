import { EVENT_SCHEMAS } from '@prescription-bot/shared-schemas';
import { EXCHANGES } from './topology.js';

/**
 * Publishes on a confirm channel and resolves only once the broker has
 * acknowledged the message.
 * @param {import('amqplib').ConfirmChannel} channel
 * @param {string} exchange
 * @param {string} routingKey
 * @param {Buffer} content
 * @param {object} options - amqplib publish options.
 * @returns {Promise<void>} resolves on broker confirm, rejects on nack.
 */
export function publishConfirmed(channel, exchange, routingKey, content, options) {
  return new Promise((resolve, reject) => {
    channel.publish(exchange, routingKey, content, options, (error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

/**
 * Builds the publisher a service uses to emit events.
 *
 * Payloads are validated against the schema registered for their routing
 * key before anything is sent. Events between our own services are still
 * untrusted data — validating on the way out means a malformed payload
 * fails at its source, where the stack trace is useful, rather than in a
 * consumer's dead-letter queue.
 * @param {object} params
 * @param {{getChannel: Function}} params.connection - from createConnection.
 * @param {{info: Function}} params.logger
 * @returns {{publish: (routingKey: string, payload: object) => Promise<void>}}
 */
export function createPublisher({ connection, logger }) {
  /**
   * Validates and publishes one event.
   * @param {string} routingKey - must have a schema in EVENT_SCHEMAS.
   * @param {object} payload - the event body.
   * @returns {Promise<void>} resolves once the broker confirms.
   * @throws {Error} if the routing key is unknown or the payload is invalid.
   */
  const publish = async (routingKey, payload) => {
    const schema = EVENT_SCHEMAS[routingKey];
    if (!schema) {
      throw new Error(`no event schema registered for routing key: ${routingKey}`);
    }

    const event = schema.parse(payload);
    const channel = await connection.getChannel();

    await publishConfirmed(
      channel,
      EXCHANGES.EVENTS,
      routingKey,
      Buffer.from(JSON.stringify(event)),
      {
        persistent: true,
        contentType: 'application/json',
        messageId: event.eventId,
      },
    );

    logger.info('event_published', {
      routingKey,
      eventId: event.eventId,
      prescriptionId: event.prescriptionId,
    });
  };

  return { publish };
}
