import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTicker } from '../../src/ticker.js';

const logger = { info: vi.fn(), error: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers();
  logger.error.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

const build = (runOnce, intervalMs = 60_000) =>
  createTicker({ runOnce, intervalMs, name: 'test_tick', logger });

describe('createTicker', () => {
  it('runs immediately rather than waiting out the first interval', async () => {
    const runOnce = vi.fn().mockResolvedValue(undefined);
    const ticker = build(runOnce);

    await ticker.start();

    expect(runOnce).toHaveBeenCalledTimes(1);
    ticker.stop();
  });

  it('runs again after the interval', async () => {
    const runOnce = vi.fn().mockResolvedValue(undefined);
    const ticker = build(runOnce);

    await ticker.start();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(runOnce).toHaveBeenCalledTimes(2);
    ticker.stop();
  });

  it('never overlaps cycles — the next is armed only after the previous finishes', async () => {
    let running = 0;
    let maxConcurrent = 0;
    const runOnce = vi.fn(async () => {
      running += 1;
      maxConcurrent = Math.max(maxConcurrent, running);
      await new Promise((resolve) => setTimeout(resolve, 90_000)); // longer than the interval
      running -= 1;
    });
    const ticker = build(runOnce);

    const started = ticker.start();
    await vi.advanceTimersByTimeAsync(300_000);
    await started;

    expect(maxConcurrent).toBe(1);
    ticker.stop();
  });

  it('survives a failing cycle and keeps ticking', async () => {
    const runOnce = vi.fn().mockRejectedValue(new Error('database down'));
    const ticker = build(runOnce);

    await ticker.start();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(runOnce).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(
      'test_tick_failed',
      expect.objectContaining({ errorMessage: 'database down' }),
    );
    ticker.stop();
  });

  it('stops scheduling once stopped', async () => {
    const runOnce = vi.fn().mockResolvedValue(undefined);
    const ticker = build(runOnce);

    await ticker.start();
    ticker.stop();
    await vi.advanceTimersByTimeAsync(600_000);

    expect(runOnce).toHaveBeenCalledTimes(1);
  });

  it('does not log a shutdown-time failure as an error', async () => {
    const runOnce = vi.fn(async () => {
      throw new Error('connection closed');
    });
    const ticker = build(runOnce);

    ticker.stop();
    await ticker.start();

    expect(logger.error).not.toHaveBeenCalled();
  });
});
