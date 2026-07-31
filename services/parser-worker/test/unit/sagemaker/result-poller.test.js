import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteMessageCommand, ReceiveMessageCommand } from '@aws-sdk/client-sqs';
import { createResultPoller } from '../../../src/sagemaker/result-poller.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const message = (id) => ({ MessageId: id, ReceiptHandle: `receipt-${id}`, Body: `body-${id}` });

/**
 * A fake SQS whose receives are scripted, so a drain loop can be driven to
 * completion without real timers or a real queue.
 */
const fakeSqs = (batches) => {
  const queue = [...batches];
  return {
    send: vi.fn(async (command) => {
      if (command instanceof ReceiveMessageCommand) {
        return { Messages: queue.shift() ?? [] };
      }
      return {};
    }),
  };
};

const buildPoller = ({ sqs, handleNotification, sweepStale = vi.fn() }) =>
  createResultPoller({
    sqs,
    queueUrl: 'https://sqs.example/queue',
    handleNotification,
    sweepStale,
    logger,
  });

const deleteCalls = (sqs) =>
  sqs.send.mock.calls.filter(([command]) => command instanceof DeleteMessageCommand);

describe('runOnce', () => {
  beforeEach(() => {
    logger.error.mockClear();
  });

  it('handles every message and deletes each one', async () => {
    const sqs = fakeSqs([[message('a'), message('b')]]);
    const handleNotification = vi.fn().mockResolvedValue(undefined);

    await buildPoller({ sqs, handleNotification }).runOnce();

    expect(handleNotification.mock.calls.map(([body]) => body)).toEqual(['body-a', 'body-b']);
    expect(deleteCalls(sqs)).toHaveLength(2);
  });

  it('keeps draining until a receive comes back empty', async () => {
    const sqs = fakeSqs([[message('a')], [message('b')]]);
    const handleNotification = vi.fn().mockResolvedValue(undefined);

    await buildPoller({ sqs, handleNotification }).runOnce();

    expect(handleNotification).toHaveBeenCalledTimes(2);
  });

  it('long-polls rather than short-polling, so an empty receive really means empty', async () => {
    const sqs = fakeSqs([]);

    await buildPoller({ sqs, handleNotification: vi.fn() }).runOnce();

    const [command] = sqs.send.mock.calls[0];
    expect(command.input.WaitTimeSeconds).toBe(20);
  });

  it('does NOT delete a message it could not handle, preserving the evidence', async () => {
    const sqs = fakeSqs([[message('a')]]);
    const handleNotification = vi.fn().mockRejectedValue(new Error('came from an unrecognised SNS topic'));

    await buildPoller({ sqs, handleNotification }).runOnce();

    expect(deleteCalls(sqs)).toHaveLength(0);
    expect(logger.error).toHaveBeenCalledWith(
      'sagemaker_notification_failed',
      expect.objectContaining({ messageId: 'a' }),
    );
  });

  it('keeps processing the rest of a batch after one message fails', async () => {
    const sqs = fakeSqs([[message('a'), message('b')]]);
    const handleNotification = vi
      .fn()
      .mockRejectedValueOnce(new Error('bad'))
      .mockResolvedValueOnce(undefined);

    await buildPoller({ sqs, handleNotification }).runOnce();

    expect(handleNotification).toHaveBeenCalledTimes(2);
    expect(deleteCalls(sqs)).toHaveLength(1);
  });

  it('sweeps stale rows after draining', async () => {
    const sqs = fakeSqs([]);
    const sweepStale = vi.fn().mockResolvedValue(undefined);

    await buildPoller({ sqs, handleNotification: vi.fn(), sweepStale }).runOnce();

    expect(sweepStale).toHaveBeenCalledTimes(1);
  });

  it('still sweeps when the drain itself fails', async () => {
    const sqs = { send: vi.fn().mockRejectedValue(new Error('network down')) };
    const sweepStale = vi.fn().mockResolvedValue(undefined);

    await buildPoller({ sqs, handleNotification: vi.fn(), sweepStale }).runOnce();

    expect(sweepStale).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      'sagemaker_result_drain_failed',
      expect.objectContaining({ errorMessage: 'network down' }),
    );
  });

  it('does not throw when the sweep fails', async () => {
    const sqs = fakeSqs([]);
    const sweepStale = vi.fn().mockRejectedValue(new Error('database down'));

    await expect(buildPoller({ sqs, handleNotification: vi.fn(), sweepStale }).runOnce()).resolves.toBeUndefined();
  });
});

describe('stop', () => {
  it('cancels the scheduled cycle', async () => {
    vi.useFakeTimers();
    const sqs = fakeSqs([]);
    const sweepStale = vi.fn().mockResolvedValue(undefined);
    const poller = buildPoller({ sqs, handleNotification: vi.fn(), sweepStale });

    await poller.start();
    sweepStale.mockClear();
    poller.stop();
    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(sweepStale).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
