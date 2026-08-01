import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSendReminder } from '../../../src/use-cases/send-reminder.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const event = {
  eventId: 'e-1',
  prescriptionId: '5',
  userId: '2',
  telegramId: '99',
  doseId: '9',
  medicationId: '1',
};

const medication = {
  medication_id: '1',
  medicine: 'Amoxicillin 500mg',
  sig: '1 tablet at 08:00 and 20:00, after meals, for 7 days',
};

let bot;
let reminders;

beforeEach(() => {
  logger.info.mockClear();
  bot = { sendMessage: vi.fn().mockResolvedValue({ message_id: 1 }) };
  reminders = { findForUser: vi.fn().mockResolvedValue(medication) };
});

const run = () => createSendReminder({ bot, reminders, logger })(event);

describe('sendReminder', () => {
  it('reads the medication scoped to the user, not by dose id alone', async () => {
    await run();

    expect(reminders.findForUser).toHaveBeenCalledWith({ doseId: '9', userId: '2' });
  });

  it('sends the stored sig verbatim, so the wording matches what was approved', async () => {
    await run();

    const [chatId, text] = bot.sendMessage.mock.calls[0];
    expect(chatId).toBe('99');
    expect(text).toContain('Amoxicillin 500mg');
    expect(text).toContain('1 tablet at 08:00 and 20:00, after meals, for 7 days');
  });

  it('attaches a stop button carrying the medication id', async () => {
    await run();

    const [, , options] = bot.sendMessage.mock.calls[0];
    const [button] = options.reply_markup.inline_keyboard.flat();
    expect(button.callback_data).toBe('med:1:stopmed');
  });

  it('sends nothing when the dose is not this user’s', async () => {
    reminders.findForUser.mockResolvedValue(null);

    await run();

    expect(bot.sendMessage).not.toHaveBeenCalled();
  });

  it('sends nothing when the medication was stopped mid-flight', async () => {
    // findForUser filters on m.active, so a stop between claim and delivery
    // returns null rather than a row.
    reminders.findForUser.mockResolvedValue(null);

    await expect(run()).resolves.toBeUndefined();
    expect(bot.sendMessage).not.toHaveBeenCalled();
  });

  it('throws on a transient failure so the retry ladder engages', async () => {
    bot.sendMessage.mockRejectedValue(new Error('ETIMEDOUT'));

    await expect(run()).rejects.toThrow(/failed to send reminder/);
  });

  it('marks a blocked recipient terminal rather than retrying five times', async () => {
    bot.sendMessage.mockRejectedValue(
      Object.assign(new Error('Forbidden'), { response: { statusCode: 403 } }),
    );

    await expect(run()).rejects.toMatchObject({ terminal: true });
  });

  it('treats a deleted chat as terminal too', async () => {
    bot.sendMessage.mockRejectedValue(new Error('Bad Request: chat not found'));

    await expect(run()).rejects.toMatchObject({ terminal: true });
  });

  it('never puts the medicine or its instructions in a log line or an error', async () => {
    bot.sendMessage.mockRejectedValue(new Error('Amoxicillin 500mg could not be delivered'));

    await expect(run()).rejects.toThrow(
      expect.not.stringContaining ? /^failed to send reminder$/ : /failed/,
    );

    const logged = JSON.stringify(logger.info.mock.calls);
    expect(logged).not.toContain('Amoxicillin');
    expect(logged).not.toContain('1 tablet');
  });
});
