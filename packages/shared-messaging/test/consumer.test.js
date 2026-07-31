import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { consume } from '../src/consumer.js';
import { EXCHANGES, MAX_RETRIES } from '../src/topology.js';

const QUEUE = 'parser-worker.prescription-uploaded';
const schema = z.object({ eventId: z.string(), prescriptionId: z.string() });
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const message = (body, headers = {}) => ({
  content: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
  properties: { messageId: 'm-1', headers },
});

/**
 * Captures the delivery callback amqplib would invoke, so a test can hand
 * it a message directly and assert what the helper did with it.
 */
const fakeConnection = () => {
  let deliver;
  const channel = {
    prefetch: vi.fn().mockResolvedValue(undefined),
    consume: vi.fn(async (_queue, onMessage) => {
      deliver = onMessage;
      return { consumerTag: 'tag-1' };
    }),
    publish: vi.fn((_e, _r, _c, _o, callback) => callback(null)),
    ack: vi.fn(),
    nack: vi.fn(),
    cancel: vi.fn().mockResolvedValue(undefined),
  };

  return {
    channel,
    connection: { getChannel: vi.fn().mockResolvedValue(channel), onReconnect: vi.fn() },
    deliver: (msg) => deliver(msg),
  };
};

describe('consume', () => {
  it('acks a message the handler processed', async () => {
    const { connection, channel, deliver } = fakeConnection();
    const handler = vi.fn().mockResolvedValue(undefined);
    await consume({ connection, queue: QUEUE, schema, handler, logger });

    await deliver(message({ eventId: 'e-1', prescriptionId: '123' }));

    expect(handler).toHaveBeenCalledWith({ eventId: 'e-1', prescriptionId: '123' }, { attempt: 0 });
    expect(channel.ack).toHaveBeenCalledTimes(1);
    expect(channel.publish).not.toHaveBeenCalled();
  });

  it('dead-letters an unparseable message without retrying it', async () => {
    const { connection, channel, deliver } = fakeConnection();
    const handler = vi.fn();
    await consume({ connection, queue: QUEUE, schema, handler, logger });

    await deliver(message('not json'));

    expect(handler).not.toHaveBeenCalled();
    expect(channel.publish.mock.calls[0][0]).toBe(EXCHANGES.DEAD);
    expect(channel.ack).toHaveBeenCalledTimes(1);
  });

  it('dead-letters a message that fails schema validation, since retrying cannot help', async () => {
    const { connection, channel, deliver } = fakeConnection();
    await consume({ connection, queue: QUEUE, schema, handler: vi.fn(), logger });

    await deliver(message({ eventId: 'e-1' }));

    expect(channel.publish.mock.calls[0][0]).toBe(EXCHANGES.DEAD);
  });

  it('does not log the offending payload when validation fails', async () => {
    const { connection, deliver } = fakeConnection();
    logger.error.mockClear();
    await consume({ connection, queue: QUEUE, schema, handler: vi.fn(), logger });

    await deliver(message({ eventId: 'e-1', secret: 'amoxicillin 500mg' }));

    const [, fields] = logger.error.mock.calls[0];
    expect(JSON.stringify(fields)).not.toContain('amoxicillin');
    expect(fields.errorMessage).toBe('event_schema_invalid');
  });

  it('schedules a retry with an incremented count when the handler throws', async () => {
    const { connection, channel, deliver } = fakeConnection();
    const handler = vi.fn().mockRejectedValue(new Error('database unavailable'));
    await consume({ connection, queue: QUEUE, schema, handler, logger });

    await deliver(message({ eventId: 'e-1', prescriptionId: '123' }));

    const [exchange, routingKey, , options] = channel.publish.mock.calls[0];
    expect(exchange).toBe(EXCHANGES.RETRY);
    expect(routingKey).toBe(QUEUE);
    expect(options.headers['x-retry-count']).toBe(1);
    expect(channel.ack).toHaveBeenCalledTimes(1);
  });

  it('carries the attempt count through to the handler', async () => {
    const { connection, deliver } = fakeConnection();
    const handler = vi.fn().mockResolvedValue(undefined);
    await consume({ connection, queue: QUEUE, schema, handler, logger });

    await deliver(message({ eventId: 'e-1', prescriptionId: '123' }, { 'x-retry-count': 3 }));

    expect(handler).toHaveBeenCalledWith(expect.anything(), { attempt: 3 });
  });

  it('dead-letters once the retry budget is used up', async () => {
    const { connection, channel, deliver } = fakeConnection();
    const handler = vi.fn().mockRejectedValue(new Error('still failing'));
    await consume({ connection, queue: QUEUE, schema, handler, logger });

    await deliver(message({ eventId: 'e-1', prescriptionId: '123' }, { 'x-retry-count': MAX_RETRIES }));

    expect(channel.publish.mock.calls[0][0]).toBe(EXCHANGES.DEAD);
  });

  it('dead-letters immediately when the handler marks the error terminal', async () => {
    const { connection, channel, deliver } = fakeConnection();
    const terminal = Object.assign(new Error('will never work'), { terminal: true });
    await consume({ connection, queue: QUEUE, schema, handler: vi.fn().mockRejectedValue(terminal), logger });

    await deliver(message({ eventId: 'e-1', prescriptionId: '123' }));

    expect(channel.publish.mock.calls[0][0]).toBe(EXCHANGES.DEAD);
  });

  it('applies the prefetch limit', async () => {
    const { connection, channel } = fakeConnection();
    await consume({ connection, queue: QUEUE, schema, handler: vi.fn(), logger, prefetch: 4 });

    expect(channel.prefetch).toHaveBeenCalledWith(4);
  });

  it('re-subscribes after a reconnect', async () => {
    const { connection, channel } = fakeConnection();
    await consume({ connection, queue: QUEUE, schema, handler: vi.fn(), logger });

    const [resubscribe] = connection.onReconnect.mock.calls[0];
    await resubscribe();

    expect(channel.consume).toHaveBeenCalledTimes(2);
  });

  it('cancels the subscription on stop', async () => {
    const { connection, channel } = fakeConnection();
    const subscription = await consume({ connection, queue: QUEUE, schema, handler: vi.fn(), logger });

    await subscription.stop();

    expect(channel.cancel).toHaveBeenCalledWith('tag-1');
  });
});
