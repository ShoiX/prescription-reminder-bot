import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { createToggleMedicationSelection } from '../../../src/use-cases/toggle-medication-selection.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const row = (overrides = {}) => ({
  id: '123',
  user_id: '42',
  status: PRESCRIPTION_STATUS.AWAITING_CONFIRMATION,
  raw_extraction: {
    envelope: {
      status: 'ok',
      medications: [
        { medicine: 'Amoxicillin 500mg', schedule: { v: 1, kind: 'fixed_times', times: ['08:00'] } },
        { medicine: 'Ibuprofen 400mg', schedule: { v: 1, kind: 'as_needed' } },
      ],
    },
    selection: [0, 1],
  },
  ...overrides,
});

let bot;
let prescriptions;

beforeEach(() => {
  logger.warn.mockClear();
  bot = { editMessageText: vi.fn().mockResolvedValue(undefined) };
  prescriptions = {
    findForUser: vi.fn().mockResolvedValue(row()),
    transitionStatus: vi.fn().mockResolvedValue(row()),
  };
});

const run = (index) =>
  createToggleMedicationSelection({ bot, prescriptions, logger })({
    prescriptionId: '123',
    userId: '42',
    index,
    message: { chat: { id: 7 }, message_id: 11 },
  });

describe('toggleMedicationSelection', () => {
  it('reads the row scoped to the user', async () => {
    await run(0);

    expect(prescriptions.findForUser).toHaveBeenCalledWith({ id: '123', userId: '42' });
  });

  it('deselects a medication that was selected', async () => {
    await run(0);

    expect(prescriptions.transitionStatus.mock.calls[0][0].rawExtraction.selection).toEqual([1]);
  });

  it('reselects a medication that was deselected', async () => {
    prescriptions.findForUser.mockResolvedValue(
      row({ raw_extraction: { ...row().raw_extraction, selection: [1] } }),
    );

    await run(0);

    expect(prescriptions.transitionStatus.mock.calls[0][0].rawExtraction.selection).toEqual([0, 1]);
  });

  it('writes the selection to the row rather than trusting the echoed keyboard', async () => {
    await run(1);

    expect(prescriptions.transitionStatus).toHaveBeenCalledWith(
      expect.objectContaining({ id: '123', userId: '42' }),
    );
  });

  it('ignores a prescription that is not this user’s', async () => {
    prescriptions.findForUser.mockResolvedValue(null);

    await run(0);

    expect(prescriptions.transitionStatus).not.toHaveBeenCalled();
    expect(bot.editMessageText).not.toHaveBeenCalled();
  });

  it('ignores a prescription that is no longer awaiting confirmation', async () => {
    prescriptions.findForUser.mockResolvedValue(row({ status: PRESCRIPTION_STATUS.CONFIRMED }));

    await run(0);

    expect(prescriptions.transitionStatus).not.toHaveBeenCalled();
  });

  it.each([[-1], [2], [99], [null]])('rejects an out-of-range index (%s)', async (index) => {
    await run(index);

    expect(prescriptions.transitionStatus).not.toHaveBeenCalled();
  });

  it('does not fail the tap when Telegram rejects the edit', async () => {
    bot.editMessageText.mockRejectedValue(new Error('message is not modified'));

    await expect(run(0)).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('confirmation_edit_failed', expect.any(Object));
  });
});
