import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { createPresentParseForConfirmation } from '../../../src/use-cases/present-parse-for-confirmation.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const parsedRow = {
  id: '123',
  user_id: '42',
  image_key: 'prescriptions/42/photo.jpg',
  status: PRESCRIPTION_STATUS.AWAITING_CONFIRMATION,
  raw_extraction: {
    envelope: {
      status: 'ok',
      medications: [
        { medicine: 'Amoxicillin 500mg', schedule: { v: 1, kind: 'fixed_times', times: ['08:00'] } },
        { medicine: 'Ibuprofen 400mg', schedule: { v: 1, kind: 'as_needed' } },
      ],
    },
  },
};

const event = (outcome) => ({
  eventId: 'e-1',
  prescriptionId: '123',
  userId: '42',
  telegramId: '99',
  outcome,
});

let bot;
let prescriptions;

beforeEach(() => {
  logger.info.mockClear();
  bot = { sendMessage: vi.fn().mockResolvedValue({ message_id: 11 }) };
  prescriptions = { transitionStatus: vi.fn().mockResolvedValue(parsedRow) };
});

const run = (outcome) =>
  createPresentParseForConfirmation({ bot, prescriptions, logger })(event(outcome));

describe('presentParseForConfirmation', () => {
  it('claims parsed → awaiting_confirmation before messaging the user', async () => {
    await run('parsed');

    expect(prescriptions.transitionStatus.mock.calls[0][0]).toMatchObject({
      id: '123',
      userId: '42',
      from: PRESCRIPTION_STATUS.PARSED,
      to: PRESCRIPTION_STATUS.AWAITING_CONFIRMATION,
    });
  });

  it('sends exactly one keyboard when the same event is redelivered', async () => {
    await run('parsed');
    prescriptions.transitionStatus.mockResolvedValue(null);
    await run('parsed');

    expect(bot.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('lists every medication with all of them selected by default', async () => {
    await run('parsed');

    const [chatId, text, options] = bot.sendMessage.mock.calls[0];
    expect(chatId).toBe('99');
    expect(text).toContain('I read 2 medications');
    expect(text).toContain('Nothing is saved yet');
    const labels = options.reply_markup.inline_keyboard.flat().map((button) => button.text);
    expect(labels.filter((label) => label.startsWith('☑️'))).toHaveLength(2);
  });

  it('records the default selection on the row, not just in the keyboard', async () => {
    await run('parsed');

    const selectionWrite = prescriptions.transitionStatus.mock.calls[1][0];
    expect(selectionWrite.rawExtraction.selection).toEqual([0, 1]);
  });

  it.each(['no_sig_found', 'unreadable'])(
    'gives %s the identical retake prompt, with no keyboard',
    async (outcome) => {
      await run(outcome);

      const [, text, options] = bot.sendMessage.mock.calls[0];
      expect(text).toContain('retake it');
      expect(options).toBeUndefined();
      expect(prescriptions.transitionStatus.mock.calls[0][0]).toMatchObject({
        from: PRESCRIPTION_STATUS.UNPARSEABLE,
        to: PRESCRIPTION_STATUS.UNPARSEABLE_NOTIFIED,
      });
    },
  );

  it('gives no_sig_found and unreadable byte-identical text', async () => {
    await run('no_sig_found');
    const first = bot.sendMessage.mock.calls[0][1];

    bot.sendMessage.mockClear();
    await run('unreadable');
    const second = bot.sendMessage.mock.calls[0][1];

    expect(first).toBe(second);
  });

  it('tells the user a failure was ours, not their photo’s', async () => {
    await run('failed');

    expect(bot.sendMessage.mock.calls[0][1]).toContain('went wrong on my side');
    expect(prescriptions.transitionStatus.mock.calls[0][0]).toMatchObject({
      from: PRESCRIPTION_STATUS.FAILED,
      to: PRESCRIPTION_STATUS.FAILED_NOTIFIED,
    });
  });

  it('rolls the status back and rethrows when the send fails, so the retry can ask again', async () => {
    bot.sendMessage.mockRejectedValue(new Error('blocked'));

    await expect(run('parsed')).rejects.toThrow();

    expect(prescriptions.transitionStatus).toHaveBeenLastCalledWith({
      id: '123',
      userId: '42',
      from: PRESCRIPTION_STATUS.AWAITING_CONFIRMATION,
      to: PRESCRIPTION_STATUS.PARSED,
    });
  });

  it('ignores an outcome it does not recognise', async () => {
    await createPresentParseForConfirmation({ bot, prescriptions, logger })({
      ...event('something_else'),
    });

    expect(prescriptions.transitionStatus).not.toHaveBeenCalled();
    expect(bot.sendMessage).not.toHaveBeenCalled();
  });
});
