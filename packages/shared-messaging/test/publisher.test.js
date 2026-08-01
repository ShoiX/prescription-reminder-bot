import { describe, expect, it, vi } from 'vitest';
import { ROUTING_KEYS } from '@prescription-bot/shared-schemas';
import { createPublisher } from '../src/publisher.js';
import { EXCHANGES } from '../src/topology.js';

const event = {
  eventId: '3f6d4b1e-9a2c-4f7b-8d1e-2c5a7b9f0e13',
  occurredAt: '2026-07-30T10:00:00.000Z',
  prescriptionId: '123',
  userId: '45',
  telegramId: '999999999',
  imageKey: 'prescriptions/45/photo.jpg',
  contentType: 'image/jpeg',
};

const fakeConnection = (publishImpl) => {
  const channel = {
    publish: vi.fn(publishImpl ?? ((_e, _r, _c, _o, callback) => callback(null))),
  };
  return { connection: { getChannel: vi.fn().mockResolvedValue(channel) }, channel };
};

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe('createPublisher', () => {
  it('publishes a validated event to the events exchange, persistently', async () => {
    const { connection, channel } = fakeConnection();
    const publisher = createPublisher({ connection, logger });

    await publisher.publish(ROUTING_KEYS.PRESCRIPTION_UPLOADED, event);

    const [exchange, routingKey, content, options] = channel.publish.mock.calls[0];
    expect(exchange).toBe(EXCHANGES.EVENTS);
    expect(routingKey).toBe(ROUTING_KEYS.PRESCRIPTION_UPLOADED);
    expect(JSON.parse(content.toString())).toMatchObject({ prescriptionId: '123', v: 1 });
    expect(options).toMatchObject({ persistent: true, contentType: 'application/json' });
  });

  it('rejects an unknown routing key before touching the channel', async () => {
    const { connection, channel } = fakeConnection();
    const publisher = createPublisher({ connection, logger });

    await expect(publisher.publish('medication.expired', event)).rejects.toThrow(/no event schema/);
    expect(channel.publish).not.toHaveBeenCalled();
  });

  it('rejects an invalid payload before touching the channel', async () => {
    const { connection, channel } = fakeConnection();
    const publisher = createPublisher({ connection, logger });

    await expect(
      publisher.publish(ROUTING_KEYS.PRESCRIPTION_UPLOADED, { ...event, contentType: 'application/pdf' }),
    ).rejects.toThrow();
    expect(channel.publish).not.toHaveBeenCalled();
  });

  it('rejects when the broker nacks, so a lost event is never reported as sent', async () => {
    const { connection } = fakeConnection((_e, _r, _c, _o, callback) => callback(new Error('nacked')));
    const publisher = createPublisher({ connection, logger });

    await expect(publisher.publish(ROUTING_KEYS.PRESCRIPTION_UPLOADED, event)).rejects.toThrow('nacked');
  });

  it('fetches the channel per publish so a reconnect is picked up', async () => {
    const { connection } = fakeConnection();
    const publisher = createPublisher({ connection, logger });

    await publisher.publish(ROUTING_KEYS.PRESCRIPTION_UPLOADED, event);
    await publisher.publish(ROUTING_KEYS.PRESCRIPTION_UPLOADED, event);

    expect(connection.getChannel).toHaveBeenCalledTimes(2);
  });
});
