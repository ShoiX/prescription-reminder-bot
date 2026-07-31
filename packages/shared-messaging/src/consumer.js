import { publishConfirmed } from './publisher.js';
import { EXCHANGES, MAX_RETRIES } from './topology.js';

/**
 * Subscribes to a queue, validating every message and owning the retry
 * ladder explicitly.
 *
 * Three outcomes, and the distinction between them matters:
 *
 * - **Handled** — ack.
 * - **Failed, might succeed later** (a transient DB or AWS error): republish
 *   to the retry exchange with an incremented `x-retry-count`, then ack.
 *   The retry queue's TTL delivers it back after a delay.
 * - **Will never succeed** — a payload that fails schema validation, an
 *   error marked `terminal`, or a message that has used up its retries:
 *   publish to the dead-letter exchange, then ack. Retrying a message that
 *   can never validate just burns the retry budget and delays the DLQ entry
 *   that a human needs to see.
 *
 * The attempt count is carried in the message header rather than read from
 * `x-death`, whose semantics vary with the quorum queue dead-letter
 * strategy in use.
 * @param {object} params
 * @param {{getChannel: Function, onReconnect: Function}} params.connection
 * @param {string} params.queue - queue to consume.
 * @param {import('zod').ZodTypeAny} params.schema - validates each payload.
 * @param {(payload: object, context: {attempt: number}) => Promise<void>} params.handler
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @param {number} [params.prefetch] - unacked messages allowed at once.
 * @returns {Promise<{stop: () => Promise<void>}>} handle to cancel the subscription.
 */
export async function consume({ connection, queue, schema, handler, logger, prefetch = 1 }) {
  let consumerTag = null;
  let stopped = false;

  /**
   * Sends a message to the dead-letter exchange, keyed by queue name so it
   * lands in that queue's own `.dead` queue.
   * @param {import('amqplib').ConfirmChannel} channel
   * @param {import('amqplib').ConsumeMessage} message
   * @returns {Promise<void>}
   */
  const deadLetter = (channel, message) =>
    publishConfirmed(channel, EXCHANGES.DEAD, queue, message.content, {
      persistent: true,
      contentType: 'application/json',
      messageId: message.properties.messageId,
      headers: message.properties.headers,
    });

  /**
   * Schedules a message for another attempt via the delay queue.
   * @param {import('amqplib').ConfirmChannel} channel
   * @param {import('amqplib').ConsumeMessage} message
   * @param {number} attempt - the attempt that just failed.
   * @returns {Promise<void>}
   */
  const scheduleRetry = (channel, message, attempt) =>
    publishConfirmed(channel, EXCHANGES.RETRY, queue, message.content, {
      persistent: true,
      contentType: 'application/json',
      messageId: message.properties.messageId,
      headers: { ...message.properties.headers, 'x-retry-count': attempt + 1 },
    });

  /**
   * Processes one delivery to completion, always acking afterwards — the
   * retry and dead-letter paths republish the message themselves, so a
   * nack would double-handle it.
   * @param {import('amqplib').ConfirmChannel} channel
   * @param {import('amqplib').ConsumeMessage|null} message
   * @returns {Promise<void>}
   */
  const handleMessage = async (channel, message) => {
    if (message === null) {
      return;
    }

    const attempt = Number(message.properties.headers?.['x-retry-count'] ?? 0);
    const messageId = message.properties.messageId;

    let payload;
    try {
      payload = schema.parse(JSON.parse(message.content.toString()));
    } catch {
      // The error is deliberately not logged: a zod or JSON parse message
      // quotes the offending value, and an event payload is not something
      // that may appear in logs.
      logger.error('event_invalid', { queue, messageId, errorMessage: 'event_schema_invalid' });
      await deadLetter(channel, message);
      channel.ack(message);
      return;
    }

    try {
      await handler(payload, { attempt });
      channel.ack(message);
    } catch (error) {
      const giveUp = error?.terminal === true || attempt >= MAX_RETRIES;

      if (giveUp) {
        logger.error('event_dead_lettered', {
          queue,
          messageId,
          attempt,
          eventId: payload.eventId,
          prescriptionId: payload.prescriptionId,
          errorMessage: error?.message,
        });
        await deadLetter(channel, message);
      } else {
        logger.warn('event_retry_scheduled', {
          queue,
          messageId,
          attempt,
          eventId: payload.eventId,
          prescriptionId: payload.prescriptionId,
          errorMessage: error?.message,
        });
        await scheduleRetry(channel, message, attempt);
      }

      channel.ack(message);
    }
  };

  /**
   * Establishes the subscription. Re-run after a reconnect.
   * @returns {Promise<void>}
   */
  const subscribe = async () => {
    if (stopped) {
      return;
    }
    const channel = await connection.getChannel();
    await channel.prefetch(prefetch);
    const { consumerTag: tag } = await channel.consume(queue, (message) =>
      handleMessage(channel, message),
    );
    consumerTag = tag;
    logger.info('consumer_started', { queue });
  };

  connection.onReconnect(subscribe);
  await subscribe();

  return {
    /**
     * Cancels the subscription; in-flight messages finish first.
     * @returns {Promise<void>}
     */
    stop: async () => {
      stopped = true;
      if (!consumerTag) {
        return;
      }
      const channel = await connection.getChannel();
      await channel.cancel(consumerTag).catch(() => {
        // Channel already gone; nothing left to cancel.
      });
      consumerTag = null;
    },
  };
}
