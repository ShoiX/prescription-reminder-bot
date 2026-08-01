import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStopMedication } from '../../../src/use-cases/stop-medication.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

let bot;
let pool;
let client;
let medications;

beforeEach(() => {
  logger.info.mockClear();
  bot = { editMessageText: vi.fn().mockResolvedValue(undefined) };
  client = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
  pool = { connect: vi.fn().mockResolvedValue(client) };
  medications = {
    stop: vi.fn().mockResolvedValue({ id: '1', medicine: 'Amoxicillin 500mg' }),
  };
});

const run = () =>
  createStopMedication({ bot, pool, medications, logger })({
    medicationId: '1',
    userId: '42',
    message: { chat: { id: 7 }, message_id: 11 },
  });

describe('stopMedication', () => {
  it('stops the medication scoped to the user', async () => {
    await run();

    expect(medications.stop).toHaveBeenCalledWith(
      expect.objectContaining({ medicationId: '1', userId: '42' }),
    );
  });

  it('runs inside a transaction, so the flag and the doses commit together', async () => {
    await run();

    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'COMMIT']);
    expect(medications.stop.mock.calls[0][0].client).toBe(client);
  });

  it('does nothing when the medication is not this user’s', async () => {
    medications.stop.mockResolvedValue(null);

    await run();

    expect(bot.editMessageText).not.toHaveBeenCalled();
  });

  it('is a no-op on a second tap', async () => {
    // `stop` filters on `active`, so an already-stopped medication returns
    // null rather than a row.
    medications.stop.mockResolvedValue(null);

    await expect(run()).resolves.toBeUndefined();
    expect(bot.editMessageText).not.toHaveBeenCalled();
  });

  it('replaces the reminder with confirmation, removing the button', async () => {
    await run();

    const [text, options] = bot.editMessageText.mock.calls[0];
    expect(text).toContain('Amoxicillin 500mg');
    expect(options.reply_markup).toBeUndefined();
  });

  it('still reports success when Telegram rejects the edit', async () => {
    bot.editMessageText.mockRejectedValue(new Error('message is not modified'));

    await expect(run()).resolves.toBeUndefined();
    expect(logger.info).toHaveBeenCalledWith('medication_stopped', expect.any(Object));
  });

  it('rolls back if stopping throws', async () => {
    medications.stop.mockRejectedValue(new Error('constraint violation'));

    await expect(run()).rejects.toThrow('constraint violation');
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'ROLLBACK']);
  });
});
