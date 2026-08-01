import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCommandReply, handleCommandMessage } from '../../../../src/telegram/handlers/command.handler.js';

describe('getCommandReply', () => {
  it('returns the /start reply', () => {
    expect(getCommandReply('/start')).toContain('sample/portfolio project only');
  });

  it('returns the /help reply', () => {
    expect(getCommandReply('/help')).toContain('How to use it');
  });

  it('ignores arguments after the command', () => {
    expect(getCommandReply('/start deep-link-payload')).toContain('sample/portfolio project only');
  });

  it('returns null for an unrecognized command', () => {
    expect(getCommandReply('/nope')).toBeNull();
  });
});

describe('handleCommandMessage', () => {
  let bot;
  let deps;
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

  beforeEach(() => {
    bot = { sendMessage: vi.fn().mockResolvedValue(undefined) };
    deps = { users: { ensure: vi.fn().mockResolvedValue({ id: '42' }) } };
  });

  it('creates the user row on /start', async () => {
    await handleCommandMessage({ bot, msg: { chat: { id: 7 }, from: { id: 99 }, text: '/start' }, logger, deps });

    expect(deps.users.ensure).toHaveBeenCalledWith({ telegramId: '99', timezone: 'Asia/Manila' });
  });

  it('does not create a user row for other text', async () => {
    await handleCommandMessage({ bot, msg: { chat: { id: 7 }, from: { id: 99 }, text: 'hello' }, logger, deps });

    expect(deps.users.ensure).not.toHaveBeenCalled();
  });

  it('nudges the user toward sending a photo when the text is not a command', async () => {
    await handleCommandMessage({ bot, msg: { chat: { id: 7 }, from: { id: 99 }, text: 'hello' }, logger, deps });

    expect(bot.sendMessage).toHaveBeenCalledWith(7, expect.stringContaining('Send me a photo'));
  });

  it('lists the available commands, since a mistyped one lands here too', async () => {
    await handleCommandMessage({ bot, msg: { chat: { id: 7 }, from: { id: 99 }, text: 'hello' }, logger, deps });

    const [, text] = bot.sendMessage.mock.calls[0];
    for (const command of ['/start', '/help', '/delete_my_data']) {
      expect(text).toContain(command);
    }
  });

  it('falls back to the hint for an unrecognized command', async () => {
    await handleCommandMessage({ bot, msg: { chat: { id: 7 }, from: { id: 99 }, text: '/nope' }, logger, deps });

    const [, text] = bot.sendMessage.mock.calls[0];
    expect(text).toContain('Send me a photo');
    expect(text).toContain('/help');
  });
});
