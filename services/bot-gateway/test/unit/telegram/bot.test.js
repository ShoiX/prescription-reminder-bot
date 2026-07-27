import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendMessageMock = vi.fn();
const messageHandlers = [];

vi.mock('node-telegram-bot-api', () => ({
  default: vi.fn().mockImplementation(() => ({
    on: (event, handler) => {
      if (event === 'message') {
        messageHandlers.push(handler);
      }
    },
    sendMessage: sendMessageMock,
  })),
}));

const { createBot } = await import('../../../src/telegram/bot.js');

describe('createBot', () => {
  beforeEach(() => {
    sendMessageMock.mockReset();
    messageHandlers.length = 0;
  });

  it('logs a failed sendMessage instead of leaving it an unhandled rejection', async () => {
    sendMessageMock.mockRejectedValue(new Error('Forbidden: bot was blocked by the user'));
    const logger = { error: vi.fn() };

    createBot('token', logger);
    messageHandlers[0]({ chat: { id: 42 }, text: 'hello' });

    await new Promise((resolve) => setImmediate(resolve));

    expect(logger.error).toHaveBeenCalledWith(
      'send_message_failed',
      expect.objectContaining({ chatId: 42, errorMessage: 'Forbidden: bot was blocked by the user' }),
    );
  });

  it('echoes text messages back to the same chat', () => {
    sendMessageMock.mockResolvedValue(undefined);
    const logger = { error: vi.fn() };

    createBot('token', logger);
    messageHandlers[0]({ chat: { id: 7 }, text: 'hi' });

    expect(sendMessageMock).toHaveBeenCalledWith(7, 'hi');
  });
});
