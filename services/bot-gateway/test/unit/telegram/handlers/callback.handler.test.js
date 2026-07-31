import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCallbackHandler } from '../../../../src/telegram/handlers/callback.handler.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

let bot;
let deps;

beforeEach(() => {
  logger.warn.mockClear();
  bot = { answerCallbackQuery: vi.fn().mockResolvedValue(undefined) };
  deps = {
    users: { ensure: vi.fn().mockResolvedValue({ id: '42' }) },
    defaultTimezone: 'Asia/Manila',
    toggleMedicationSelection: vi.fn().mockResolvedValue(undefined),
    confirmMedications: vi.fn().mockResolvedValue({ saved: true }),
    discardPrescription: vi.fn().mockResolvedValue(undefined),
    deleteUserData: vi.fn().mockResolvedValue(undefined),
  };
});

const query = (data, fromId = 99) => ({
  id: 'cb-1',
  data,
  from: { id: fromId },
  message: { chat: { id: 7 }, message_id: 11 },
});

const run = (data, fromId) => createCallbackHandler({ bot, deps, logger })(query(data, fromId));

describe('handleCallbackQuery', () => {
  it('resolves the user from the authenticated sender, not the callback payload', async () => {
    await run('rx:123:save', 99);

    expect(deps.users.ensure).toHaveBeenCalledWith({ telegramId: '99', timezone: 'Asia/Manila' });
    expect(deps.confirmMedications).toHaveBeenCalledWith(
      expect.objectContaining({ prescriptionId: '123', userId: '42' }),
    );
  });

  it('passes another user’s prescription id through unchanged, for the repository to reject', async () => {
    // The handler does not decide ownership; it hands the claimed id and
    // the authenticated user to the use-case, whose UPDATE is scoped by
    // both and simply matches nothing.
    await run('rx:999999:save', 99);

    expect(deps.confirmMedications).toHaveBeenCalledWith(
      expect.objectContaining({ prescriptionId: '999999', userId: '42' }),
    );
  });

  it('routes a toggle with its index', async () => {
    await run('rx:123:t:1');

    expect(deps.toggleMedicationSelection).toHaveBeenCalledWith(
      expect.objectContaining({ prescriptionId: '123', userId: '42', index: 1 }),
    );
  });

  it('routes a discard', async () => {
    await run('rx:123:discard');

    expect(deps.discardPrescription).toHaveBeenCalledWith(
      expect.objectContaining({ prescriptionId: '123', userId: '42' }),
    );
  });

  it('routes a data deletion', async () => {
    await run('rx:0:deldata');

    expect(deps.deleteUserData).toHaveBeenCalledWith(expect.objectContaining({ userId: '42' }));
  });

  it('answers the query on every successful path, so the button stops spinning', async () => {
    for (const data of ['rx:123:t:0', 'rx:123:save', 'rx:123:discard', 'rx:0:deldata']) {
      bot.answerCallbackQuery.mockClear();
      await run(data);
      expect(bot.answerCallbackQuery).toHaveBeenCalledWith('cb-1');
    }
  });

  it('answers the query even when the callback data is malformed', async () => {
    await run('garbage');

    expect(bot.answerCallbackQuery).toHaveBeenCalledWith('cb-1');
    expect(deps.confirmMedications).not.toHaveBeenCalled();
    expect(deps.users.ensure).not.toHaveBeenCalled();
  });

  it('tells the user why nothing was saved when their selection was empty', async () => {
    deps.confirmMedications.mockResolvedValue({ saved: false, reason: 'empty_selection' });

    await run('rx:123:save');

    expect(bot.answerCallbackQuery).toHaveBeenCalledWith('cb-1', {
      text: 'Select at least one medication first.',
    });
  });

  it('does not fail the tap when answering the query itself fails', async () => {
    bot.answerCallbackQuery.mockRejectedValue(new Error('query is too old'));

    await expect(run('rx:123:discard')).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('answer_callback_failed', expect.any(Object));
  });
});
