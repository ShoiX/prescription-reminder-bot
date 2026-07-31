import amqp from 'amqplib';
import { assertTopology } from './topology.js';

const INITIAL_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 30_000;

/**
 * Wraps a single AMQP connection and its channel, reconnecting on drop.
 *
 * Callers never hold a channel across awaits — they ask for one each time
 * via `getChannel()`, so a channel replaced by a reconnect is picked up
 * automatically instead of being used after it's dead.
 *
 * The channel is a **confirm channel**: publishers wait for the broker to
 * acknowledge a message before treating it as sent. Without that, an event
 * published just before a broker restart is silently lost, and the whole
 * pipeline is built on the assumption that a published event will arrive.
 * @param {object} params
 * @param {string} params.url - AMQP connection URL.
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {{getChannel: Function, onReconnect: Function, close: Function}}
 */
export function createConnection({ url, logger }) {
  let connection = null;
  let channel = null;
  let pending = null;
  let closed = false;
  let backoffMs = INITIAL_BACKOFF_MS;
  const reconnectListeners = [];

  /**
   * Opens a connection and confirm channel, and declares the topology.
   * @returns {Promise<import('amqplib').ConfirmChannel>} the live channel.
   */
  const open = async () => {
    connection = await amqp.connect(url);
    // 'error' is always followed by 'close'; recovery is driven from
    // 'close' alone so a dropped connection is only handled once.
    connection.on('error', () => {});
    connection.on('close', handleDrop);

    channel = await connection.createConfirmChannel();
    channel.on('error', () => {});

    await assertTopology(channel);
    backoffMs = INITIAL_BACKOFF_MS;
    return channel;
  };

  /**
   * Handles a dropped connection by reconnecting with capped backoff and
   * notifying listeners so consumers can re-subscribe.
   * @returns {void}
   */
  const handleDrop = () => {
    if (closed) {
      return;
    }

    connection = null;
    channel = null;
    pending = null;
    logger.warn('amqp_connection_lost', { durationMs: backoffMs });

    setTimeout(async () => {
      if (closed) {
        return;
      }
      try {
        await getChannel();
        logger.info('amqp_reconnected', {});
        for (const listener of reconnectListeners) {
          await listener();
        }
      } catch (error) {
        backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
        handleDrop();
      }
    }, backoffMs);
  };

  /**
   * Returns the live confirm channel, opening one if needed. Concurrent
   * callers share a single in-flight connect rather than racing.
   * @returns {Promise<import('amqplib').ConfirmChannel>} the channel.
   */
  const getChannel = async () => {
    if (channel) {
      return channel;
    }
    if (!pending) {
      pending = open().finally(() => {
        pending = null;
      });
    }
    return pending;
  };

  /**
   * Registers a callback to run after a successful reconnect — consumers
   * use this to re-establish their subscription.
   * @param {() => Promise<void>|void} listener
   * @returns {void}
   */
  const onReconnect = (listener) => {
    reconnectListeners.push(listener);
  };

  /**
   * Closes the connection and stops reconnecting.
   * @returns {Promise<void>}
   */
  const close = async () => {
    closed = true;
    const live = connection;
    connection = null;
    channel = null;
    await live?.close().catch(() => {
      // Already gone; shutting down either way.
    });
  };

  return { getChannel, onReconnect, close };
}
