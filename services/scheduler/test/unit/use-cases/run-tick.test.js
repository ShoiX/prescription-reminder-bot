import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRunTick } from '../../../src/use-cases/run-tick.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const medication = (id, schedule) => ({ id, schedule });
const ongoing = { kind: 'fixed_times', times: ['08:00'], duration: { kind: 'ongoing' } };

let doses;
let publishReminderDue;

/** findActive pages, so a fake must return an empty page to terminate. */
const paged = (...pages) => {
  const queue = [...pages, []];
  return vi.fn(async () => queue.shift() ?? []);
};

beforeEach(() => {
  logger.error.mockClear();
  doses = {
    findActive: paged(),
    materialize: vi.fn().mockResolvedValue(0),
    claimDue: vi.fn().mockResolvedValue([]),
  };
  publishReminderDue = vi.fn().mockResolvedValue(undefined);
});

const run = (overrides = {}) =>
  createRunTick({
    doses,
    publishReminderDue,
    timezone: 'Asia/Manila',
    horizonDays: 7,
    graceMs: 7_200_000,
    logger,
    ...overrides,
  })();

describe('materializing', () => {
  it('passes the schedule’s daily times and the configured window to SQL', async () => {
    doses.findActive = paged([medication('1', ongoing)]);

    await run();

    expect(doses.materialize).toHaveBeenCalledWith({
      medicationId: '1',
      timezone: 'Asia/Manila',
      horizonDays: 7,
      times: ['08:00'],
      doseCap: null,
      graceMs: 7_200_000,
    });
  });

  it('skips medications that never remind, without touching the database', async () => {
    doses.findActive = paged([
      medication('1', { kind: 'as_needed', duration: { kind: 'ongoing' } }),
      medication('2', { kind: 'fixed_times', times: ['08:00'] }), // no duration
    ]);

    await run();

    expect(doses.materialize).not.toHaveBeenCalled();
  });

  it('passes a dose cap only for a counted-out course', async () => {
    doses.findActive = paged([
      medication('1', { ...ongoing, duration: { kind: 'doses', value: 21 } }),
      medication('2', { ...ongoing, duration: { kind: 'days', value: 7 } }),
    ]);

    await run();

    expect(doses.materialize.mock.calls[0][0].doseCap).toBe(21);
    expect(doses.materialize.mock.calls[1][0].doseCap).toBeNull();
  });

  it('keeps going when one medication fails', async () => {
    doses.findActive = paged([medication('1', ongoing), medication('2', ongoing)]);
    doses.materialize.mockRejectedValueOnce(new Error('bad schedule'));

    const result = await run();

    expect(doses.materialize).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(
      'materialize_failed',
      expect.objectContaining({ medicationId: '1' }),
    );
    expect(result.materialized).toBe(0);
  });

  it('pages until a page comes back empty', async () => {
    doses.findActive = paged([medication('1', ongoing)], [medication('2', ongoing)]);

    await run();

    expect(doses.materialize).toHaveBeenCalledTimes(2);
    expect(doses.findActive.mock.calls[1][0].afterId).toBe('1');
  });
});

describe('heartbeat', () => {
  it('logs every tick, including the quiet ones', async () => {
    // Most ticks find nothing: the window is already materialized and no
    // dose is due. Suppressing those makes a healthy scheduler look
    // identical to a wedged one in the logs.
    logger.info.mockClear();

    const result = await run();

    expect(result).toEqual({ materialized: 0, reminded: 0 });
    expect(logger.info).toHaveBeenCalledWith('tick_completed', { materialized: 0, reminded: 0 });
  });

  it('reports the real counts when work happened', async () => {
    doses.findActive = paged([medication('1', ongoing)]);
    doses.materialize.mockResolvedValue(14);
    doses.claimDue.mockResolvedValue([
      { dose_id: '1', medication_id: '1', prescription_id: '5', user_id: '2', telegram_id: '99' },
    ]);
    logger.info.mockClear();

    await run();

    expect(logger.info).toHaveBeenCalledWith('tick_completed', { materialized: 14, reminded: 1 });
  });
});

describe('reminding', () => {
  const claimed = {
    dose_id: '9',
    medication_id: '1',
    prescription_id: '5',
    user_id: '2',
    telegram_id: '99',
  };

  it('publishes one reminder per claimed dose', async () => {
    doses.claimDue.mockResolvedValue([claimed, { ...claimed, dose_id: '10' }]);

    const result = await run();

    expect(publishReminderDue).toHaveBeenCalledTimes(2);
    expect(result.reminded).toBe(2);
  });

  it('materializes before claiming, so a dose created now can fire now', async () => {
    const order = [];
    doses.findActive = vi.fn(async () => {
      order.push('materialize');
      return [];
    });
    doses.claimDue = vi.fn(async () => {
      order.push('claim');
      return [];
    });

    await run();

    expect(order).toEqual(['materialize', 'claim']);
  });

  it('does not retry a publish failure — the dose is already marked sent', async () => {
    doses.claimDue.mockResolvedValue([claimed]);
    publishReminderDue.mockRejectedValue(new Error('broker down'));

    const result = await run();

    expect(result.reminded).toBe(0);
    expect(publishReminderDue).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      'reminder_publish_failed',
      expect.objectContaining({ doseId: '9' }),
    );
  });

  it('keeps publishing the rest of a batch after one fails', async () => {
    doses.claimDue.mockResolvedValue([claimed, { ...claimed, dose_id: '10' }]);
    publishReminderDue.mockRejectedValueOnce(new Error('transient'));

    expect((await run()).reminded).toBe(1);
    expect(publishReminderDue).toHaveBeenCalledTimes(2);
  });

  it('bounds the claim by the delivery grace window', async () => {
    await run();

    expect(doses.claimDue).toHaveBeenCalledWith({ graceMs: 7_200_000 });
  });
});
