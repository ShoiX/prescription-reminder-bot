import { describe, expect, it, vi } from 'vitest';
import {
  DELIVERY_LIMIT,
  EXCHANGES,
  QUEUES,
  RETRY_TTL_MS,
  ROUTING_KEYS,
  assertTopology,
  deadQueueFor,
  retryQueueFor,
} from '../src/topology.js';

const fakeChannel = () => ({
  assertExchange: vi.fn().mockResolvedValue(undefined),
  assertQueue: vi.fn().mockResolvedValue(undefined),
  bindQueue: vi.fn().mockResolvedValue(undefined),
});

/**
 * These assertions are deliberately exact rather than loose. This topology
 * is the contract between bot-gateway and parser-worker, and a queue
 * argument that silently changes (a different DLX, a missing TTL) breaks
 * retries in a way that only shows up in production.
 */
describe('assertTopology', () => {
  it('declares all four exchanges with the right types', async () => {
    const channel = fakeChannel();
    await assertTopology(channel);

    expect(channel.assertExchange.mock.calls).toEqual([
      [EXCHANGES.EVENTS, 'topic', { durable: true }],
      [EXCHANGES.RETRY, 'direct', { durable: true }],
      [EXCHANGES.REQUEUE, 'direct', { durable: true }],
      [EXCHANGES.DEAD, 'direct', { durable: true }],
    ]);
  });

  it('declares the main queue as a quorum queue that dead-letters by queue name', async () => {
    const channel = fakeChannel();
    await assertTopology(channel);

    const queue = QUEUES.PARSER_WORKER_PRESCRIPTION_UPLOADED;
    expect(channel.assertQueue).toHaveBeenCalledWith(queue, {
      durable: true,
      arguments: {
        'x-queue-type': 'quorum',
        'x-delivery-limit': DELIVERY_LIMIT,
        'x-dead-letter-exchange': EXCHANGES.DEAD,
        'x-dead-letter-routing-key': queue,
      },
    });
  });

  it('declares the retry queue with a TTL that dead-letters back to requeue', async () => {
    const channel = fakeChannel();
    await assertTopology(channel);

    const queue = QUEUES.PARSER_WORKER_PRESCRIPTION_UPLOADED;
    expect(channel.assertQueue).toHaveBeenCalledWith(retryQueueFor(queue), {
      durable: true,
      arguments: {
        'x-queue-type': 'quorum',
        'x-message-ttl': RETRY_TTL_MS,
        'x-dead-letter-exchange': EXCHANGES.REQUEUE,
        'x-dead-letter-routing-key': queue,
      },
    });
  });

  it('binds each main queue to both the events and requeue exchanges', async () => {
    const channel = fakeChannel();
    await assertTopology(channel);

    const queue = QUEUES.PARSER_WORKER_PRESCRIPTION_UPLOADED;
    expect(channel.bindQueue).toHaveBeenCalledWith(
      queue,
      EXCHANGES.EVENTS,
      ROUTING_KEYS.PRESCRIPTION_UPLOADED,
    );
    expect(channel.bindQueue).toHaveBeenCalledWith(queue, EXCHANGES.REQUEUE, queue);
  });

  it('binds the notifier queue to reminder.due', async () => {
    const channel = fakeChannel();
    await assertTopology(channel);

    expect(channel.bindQueue).toHaveBeenCalledWith(
      QUEUES.NOTIFIER_REMINDER_DUE,
      EXCHANGES.EVENTS,
      ROUTING_KEYS.REMINDER_DUE,
    );
  });

  it('routes retries by queue name, not by routing key', async () => {
    const channel = fakeChannel();
    await assertTopology(channel);

    const queue = QUEUES.BOT_GATEWAY_PRESCRIPTION_PARSED;
    expect(channel.bindQueue).toHaveBeenCalledWith(retryQueueFor(queue), EXCHANGES.RETRY, queue);
    expect(channel.bindQueue).toHaveBeenCalledWith(deadQueueFor(queue), EXCHANGES.DEAD, queue);
  });

  it('declares a triplet for every consumer', async () => {
    const channel = fakeChannel();
    await assertTopology(channel);

    const declared = channel.assertQueue.mock.calls.map(([name]) => name);
    expect(declared).toEqual([
      QUEUES.PARSER_WORKER_PRESCRIPTION_UPLOADED,
      retryQueueFor(QUEUES.PARSER_WORKER_PRESCRIPTION_UPLOADED),
      deadQueueFor(QUEUES.PARSER_WORKER_PRESCRIPTION_UPLOADED),
      QUEUES.BOT_GATEWAY_PRESCRIPTION_PARSED,
      retryQueueFor(QUEUES.BOT_GATEWAY_PRESCRIPTION_PARSED),
      deadQueueFor(QUEUES.BOT_GATEWAY_PRESCRIPTION_PARSED),
      QUEUES.NOTIFIER_REMINDER_DUE,
      retryQueueFor(QUEUES.NOTIFIER_REMINDER_DUE),
      deadQueueFor(QUEUES.NOTIFIER_REMINDER_DUE),
    ]);
  });
});
