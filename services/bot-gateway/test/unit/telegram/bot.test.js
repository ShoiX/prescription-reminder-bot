import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendMessageMock = vi.fn();
const messageHandlers = [];
const handlePhotoMessageMock = vi.fn().mockResolvedValue(undefined);
const handleDocumentMessageMock = vi.fn().mockResolvedValue(undefined);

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

vi.mock('../../../src/telegram/handlers/photo.handler.js', () => ({
  handlePhotoMessage: handlePhotoMessageMock,
  handleDocumentMessage: handleDocumentMessageMock,
}));

const { createBot } = await import('../../../src/telegram/bot.js');

describe('createBot', () => {
  beforeEach(() => {
    sendMessageMock.mockReset().mockResolvedValue(undefined);
    handlePhotoMessageMock.mockClear();
    handleDocumentMessageMock.mockClear();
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

  it('replies with the disclaimer on /start', () => {
    const logger = { error: vi.fn() };

    createBot('token', logger);
    messageHandlers[0]({ chat: { id: 7 }, text: '/start' });

    expect(sendMessageMock).toHaveBeenCalledWith(7, expect.stringContaining('sample/portfolio project only'));
  });

  it('replies with a hint for other text', () => {
    const logger = { error: vi.fn() };

    createBot('token', logger);
    messageHandlers[0]({ chat: { id: 7 }, text: 'hi' });

    expect(sendMessageMock).toHaveBeenCalledWith(7, 'Send me a photo of your prescription to get started.');
  });

  it('dispatches photo messages to the photo handler', () => {
    const logger = { error: vi.fn() };
    const msg = { chat: { id: 7 }, from: { id: 99 }, photo: [{ file_id: 'a' }, { file_id: 'b' }] };

    createBot('token', logger);
    messageHandlers[0](msg);

    expect(handlePhotoMessageMock).toHaveBeenCalledWith(
      expect.objectContaining({ msg, rateLimiter: expect.any(Object), logger }),
    );
    expect(sendMessageMock).not.toHaveBeenCalled();
  });

  it('dispatches document messages to the document handler instead of processing them', () => {
    const logger = { error: vi.fn() };
    const msg = { chat: { id: 7 }, from: { id: 99 }, document: { file_id: 'a', mime_type: 'application/pdf' } };

    createBot('token', logger);
    messageHandlers[0](msg);

    expect(handleDocumentMessageMock).toHaveBeenCalledWith(expect.objectContaining({ msg, logger }));
    expect(sendMessageMock).not.toHaveBeenCalled();
  });
});
