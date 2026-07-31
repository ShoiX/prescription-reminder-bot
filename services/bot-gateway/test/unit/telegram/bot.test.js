import { beforeEach, describe, expect, it, vi } from 'vitest';

const messageHandlers = [];
const handlePhotoMessageMock = vi.fn().mockResolvedValue(undefined);
const handleDocumentMessageMock = vi.fn().mockResolvedValue(undefined);
const handleCommandMessageMock = vi.fn().mockResolvedValue(undefined);

vi.mock('node-telegram-bot-api', () => ({
  default: vi.fn().mockImplementation(() => ({
    on: (event, handler) => {
      if (event === 'message') {
        messageHandlers.push(handler);
      }
    },
  })),
}));

vi.mock('../../../src/telegram/handlers/photo.handler.js', () => ({
  handlePhotoMessage: handlePhotoMessageMock,
  handleDocumentMessage: handleDocumentMessageMock,
}));

vi.mock('../../../src/telegram/handlers/command.handler.js', () => ({
  handleCommandMessage: handleCommandMessageMock,
}));

const { createBot } = await import('../../../src/telegram/bot.js');

const deps = { users: {}, prescriptions: {}, imageStore: {}, publisher: {} };
const privateChat = { id: 7, type: 'private' };

describe('createBot', () => {
  let logger;

  beforeEach(() => {
    handlePhotoMessageMock.mockClear().mockResolvedValue(undefined);
    handleDocumentMessageMock.mockClear().mockResolvedValue(undefined);
    handleCommandMessageMock.mockClear().mockResolvedValue(undefined);
    messageHandlers.length = 0;
    logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  });

  const deliver = (msg) => {
    createBot({ token: 'token', logger, deps });
    messageHandlers[0](msg);
  };

  it('dispatches photo messages to the photo handler', () => {
    const msg = { chat: privateChat, from: { id: 99 }, photo: [{ file_id: 'a' }, { file_id: 'b' }] };

    deliver(msg);

    expect(handlePhotoMessageMock).toHaveBeenCalledWith(
      expect.objectContaining({ msg, rateLimiter: expect.any(Object), logger, deps }),
    );
  });

  it('dispatches document messages to the document handler instead of processing them', () => {
    const msg = { chat: privateChat, from: { id: 99 }, document: { file_id: 'a' } };

    deliver(msg);

    expect(handleDocumentMessageMock).toHaveBeenCalledWith(expect.objectContaining({ msg, logger }));
    expect(handlePhotoMessageMock).not.toHaveBeenCalled();
  });

  it('dispatches text to the command handler', () => {
    const msg = { chat: privateChat, from: { id: 99 }, text: '/start' };

    deliver(msg);

    expect(handleCommandMessageMock).toHaveBeenCalledWith(
      expect.objectContaining({ msg, logger, deps }),
    );
  });

  it('ignores messages from group chats, so prescriptions are never handled in public', () => {
    deliver({ chat: { id: 7, type: 'group' }, from: { id: 99 }, photo: [{ file_id: 'a' }] });

    expect(handlePhotoMessageMock).not.toHaveBeenCalled();
    expect(handleCommandMessageMock).not.toHaveBeenCalled();
  });

  it('ignores messages with no text, photo, or document', () => {
    deliver({ chat: privateChat, from: { id: 99 }, sticker: {} });

    expect(handleCommandMessageMock).not.toHaveBeenCalled();
  });

  it('logs a rejected handler instead of leaving it an unhandled rejection', async () => {
    handlePhotoMessageMock.mockRejectedValue(new Error('Forbidden: bot was blocked by the user'));

    deliver({ chat: privateChat, from: { id: 99 }, photo: [{ file_id: 'a' }] });
    await new Promise((resolve) => setImmediate(resolve));

    expect(logger.error).toHaveBeenCalledWith(
      'photo_handler_failed',
      expect.objectContaining({ telegramId: 99, errorMessage: 'Forbidden: bot was blocked by the user' }),
    );
  });
});
