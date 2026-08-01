import { ROUTING_KEYS } from '@prescription-bot/shared-schemas';

/**
 * Every exchange this system uses.
 *
 * `retry` and `requeue` are two exchanges rather than one on purpose. If a
 * retried message went back through `events`, it would fan out to *every*
 * queue bound to that routing key — so a message one consumer failed would
 * be redelivered to consumers that had already handled it. Routing the
 * retry by queue name instead sends it back to exactly the queue it came
 * from.
 */
export const EXCHANGES = Object.freeze({
  EVENTS: 'prescription.events',
  RETRY: 'prescription.retry',
  REQUEUE: 'prescription.requeue',
  DEAD: 'prescription.dead',
});

/** How long a failed message waits before being redelivered. */
export const RETRY_TTL_MS = 30_000;

/** How many times the consumer helper will retry before dead-lettering. */
export const MAX_RETRIES = 5;

/**
 * RabbitMQ's own redelivery cap on the main queue. This is a backstop for
 * crash-before-ack loops only — ordinary handler failures are counted by
 * the consumer helper, which owns the retry ladder explicitly rather than
 * inferring a count from `x-death` (quorum queues make that
 * version-dependent).
 */
export const DELIVERY_LIMIT = 10;

/** Queue names, one per (consumer, event) pair. */
export const QUEUES = Object.freeze({
  PARSER_WORKER_PRESCRIPTION_UPLOADED: 'parser-worker.prescription-uploaded',
  BOT_GATEWAY_PRESCRIPTION_PARSED: 'bot-gateway.prescription-parsed',
  NOTIFIER_REMINDER_DUE: 'notifier.reminder-due',
});

/**
 * Re-exported from shared-schemas, where each routing key is defined
 * alongside the schema its payload must satisfy. Services read topology
 * strings from here; the definition lives next to the schema so the two
 * cannot drift.
 */
export { ROUTING_KEYS };

/**
 * The delay queue a failed message waits in before redelivery.
 * @param {string} queue - the main queue name.
 * @returns {string} its retry queue's name.
 */
export const retryQueueFor = (queue) => `${queue}.retry`;

/**
 * The terminal parking queue for messages that will never succeed.
 * @param {string} queue - the main queue name.
 * @returns {string} its dead-letter queue's name.
 */
export const deadQueueFor = (queue) => `${queue}.dead`;

/** Every (queue, routing key) pair the topology binds. */
const CONSUMERS = Object.freeze([
  {
    queue: QUEUES.PARSER_WORKER_PRESCRIPTION_UPLOADED,
    routingKey: ROUTING_KEYS.PRESCRIPTION_UPLOADED,
  },
  {
    queue: QUEUES.BOT_GATEWAY_PRESCRIPTION_PARSED,
    routingKey: ROUTING_KEYS.PRESCRIPTION_PARSED,
  },
  {
    queue: QUEUES.NOTIFIER_REMINDER_DUE,
    routingKey: ROUTING_KEYS.REMINDER_DUE,
  },
]);

/**
 * Declares every exchange, queue, and binding this system needs.
 *
 * Idempotent — safe to call on every boot and after every reconnect, which
 * is what lets any service start first without ordering constraints. All
 * queues are quorum queues, per the durability posture in README.md.
 * @param {import('amqplib').Channel} channel - the channel to declare on.
 * @returns {Promise<void>} resolves once the whole topology exists.
 */
export async function assertTopology(channel) {
  await channel.assertExchange(EXCHANGES.EVENTS, 'topic', { durable: true });
  await channel.assertExchange(EXCHANGES.RETRY, 'direct', { durable: true });
  await channel.assertExchange(EXCHANGES.REQUEUE, 'direct', { durable: true });
  await channel.assertExchange(EXCHANGES.DEAD, 'direct', { durable: true });

  for (const { queue, routingKey } of CONSUMERS) {
    await channel.assertQueue(queue, {
      durable: true,
      arguments: {
        'x-queue-type': 'quorum',
        'x-delivery-limit': DELIVERY_LIMIT,
        'x-dead-letter-exchange': EXCHANGES.DEAD,
        'x-dead-letter-routing-key': queue,
      },
    });
    await channel.bindQueue(queue, EXCHANGES.EVENTS, routingKey);
    await channel.bindQueue(queue, EXCHANGES.REQUEUE, queue);

    await channel.assertQueue(retryQueueFor(queue), {
      durable: true,
      arguments: {
        'x-queue-type': 'quorum',
        'x-message-ttl': RETRY_TTL_MS,
        'x-dead-letter-exchange': EXCHANGES.REQUEUE,
        'x-dead-letter-routing-key': queue,
      },
    });
    await channel.bindQueue(retryQueueFor(queue), EXCHANGES.RETRY, queue);

    await channel.assertQueue(deadQueueFor(queue), {
      durable: true,
      arguments: { 'x-queue-type': 'quorum' },
    });
    await channel.bindQueue(deadQueueFor(queue), EXCHANGES.DEAD, queue);
  }
}
