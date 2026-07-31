import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { createDiscardPrescription } from '../../../src/use-cases/discard-prescription.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

let bot;
let prescriptions;
let imageStore;

beforeEach(() => {
  bot = { editMessageText: vi.fn().mockResolvedValue(undefined) };
  prescriptions = {
    transitionStatus: vi.fn().mockResolvedValue({ id: '123', image_key: 'prescriptions/42/photo.jpg' }),
  };
  imageStore = { remove: vi.fn().mockResolvedValue(undefined) };
});

const run = () =>
  createDiscardPrescription({ bot, prescriptions, imageStore, logger })({
    prescriptionId: '123',
    userId: '42',
    message: { chat: { id: 7 }, message_id: 11 },
  });

describe('discardPrescription', () => {
  it('claims the discard scoped to the user', async () => {
    await run();

    expect(prescriptions.transitionStatus).toHaveBeenCalledWith({
      id: '123',
      userId: '42',
      from: PRESCRIPTION_STATUS.AWAITING_CONFIRMATION,
      to: PRESCRIPTION_STATUS.DISCARDED,
    });
  });

  it('deletes the image of a prescription the user rejected', async () => {
    await run();

    expect(imageStore.remove).toHaveBeenCalledWith({ imageKey: 'prescriptions/42/photo.jpg' });
  });

  it('does nothing when the prescription is not this user’s or was already handled', async () => {
    prescriptions.transitionStatus.mockResolvedValue(null);

    await run();

    expect(imageStore.remove).not.toHaveBeenCalled();
    expect(bot.editMessageText).not.toHaveBeenCalled();
  });

  it('replaces the keyboard so it cannot be tapped again', async () => {
    await run();

    const [text, options] = bot.editMessageText.mock.calls[0];
    expect(text).toContain('nothing was saved');
    expect(options.reply_markup).toBeUndefined();
  });

  it('still confirms the discard when deleting the image fails', async () => {
    imageStore.remove.mockRejectedValue(new Error('access denied'));

    await expect(run()).resolves.toBeUndefined();
    expect(bot.editMessageText).toHaveBeenCalled();
  });
});
