import { beforeEach, describe, expect, it, vi } from 'vitest';

const ingestPrescriptionPhotoMock = vi.fn();

vi.mock('../../../../src/use-cases/ingest-prescription-photo.js', () => ({
  ingestPrescriptionPhoto: ingestPrescriptionPhotoMock,
}));

const { handleDocumentMessage, handlePhotoMessage } = await import(
  '../../../../src/telegram/handlers/photo.handler.js'
);

function buildBot(overrides = {}) {
  return {
    sendMessage: vi.fn().mockResolvedValue(undefined),
    getFileLink: vi.fn().mockResolvedValue('https://api.telegram.org/file/fake.jpg'),
    ...overrides,
  };
}

describe('handlePhotoMessage', () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const deps = { users: {}, prescriptions: {}, imageStore: {}, publisher: {} };
  const msg = {
    chat: { id: 7 },
    from: { id: 99 },
    photo: [{ file_id: 'small' }, { file_id: 'large', file_size: 500 }],
  };

  beforeEach(() => {
    ingestPrescriptionPhotoMock.mockReset();
    logger.error.mockClear();
  });

  it('picks the largest PhotoSize and passes the Telegram id as a string', async () => {
    ingestPrescriptionPhotoMock.mockResolvedValue({ ok: true, prescriptionId: '123' });
    const bot = buildBot();

    await handlePhotoMessage({ bot, msg, rateLimiter: { isAllowed: () => true }, logger, deps });

    expect(ingestPrescriptionPhotoMock).toHaveBeenCalledWith(
      expect.objectContaining({
        telegramId: '99',
        photoSize: { file_id: 'large', file_size: 500 },
        deps,
      }),
    );
  });

  it('sets the user’s expectations about how long parsing takes', async () => {
    ingestPrescriptionPhotoMock.mockResolvedValue({ ok: true, prescriptionId: '123' });
    const bot = buildBot();

    await handlePhotoMessage({ bot, msg, rateLimiter: { isAllowed: () => true }, logger, deps });

    expect(bot.sendMessage).toHaveBeenCalledWith(7, expect.stringContaining('up to 15 minutes'));
  });

  it.each([
    ['rate_limited', 'too quickly'],
    ['too_large', 'too large'],
    ['invalid_type', "couldn't recognize"],
    ['processing_failed', 'went wrong'],
  ])('replies with a specific message for reason=%s', async (reason, expectedSubstring) => {
    ingestPrescriptionPhotoMock.mockResolvedValue({ ok: false, reason });
    const bot = buildBot();

    await handlePhotoMessage({ bot, msg, rateLimiter: { isAllowed: () => true }, logger, deps });

    expect(bot.sendMessage).toHaveBeenCalledWith(7, expect.stringContaining(expectedSubstring));
  });

  it('logs instead of throwing when the reply itself fails to send', async () => {
    ingestPrescriptionPhotoMock.mockResolvedValue({ ok: true, prescriptionId: '123' });
    const bot = buildBot({ sendMessage: vi.fn().mockRejectedValue(new Error('blocked')) });

    await handlePhotoMessage({ bot, msg, rateLimiter: { isAllowed: () => true }, logger, deps });

    expect(logger.error).toHaveBeenCalledWith(
      'send_message_failed',
      expect.objectContaining({ chatId: 7 }),
    );
  });
});

describe('handleDocumentMessage', () => {
  it('rejects with guidance to send as a photo instead', async () => {
    const bot = buildBot();
    const logger = { error: vi.fn() };
    const msg = { chat: { id: 7 }, document: { file_id: 'a', mime_type: 'application/pdf' } };

    await handleDocumentMessage({ bot, msg, logger });

    expect(bot.sendMessage).toHaveBeenCalledWith(7, expect.stringContaining('as a photo'));
  });
});
