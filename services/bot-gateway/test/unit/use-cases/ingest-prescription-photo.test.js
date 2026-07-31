import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESCRIPTION_STATUS, ROUTING_KEYS } from '@prescription-bot/shared-schemas';
import { MAX_FILE_SIZE_BYTES } from '../../../src/security/upload-guard.js';
import { ingestPrescriptionPhoto } from '../../../src/use-cases/ingest-prescription-photo.js';

const JPEG_BUFFER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

function buildDeps(overrides = {}) {
  return {
    users: { ensure: vi.fn().mockResolvedValue({ id: '42', timezone: 'Asia/Manila' }) },
    prescriptions: {
      create: vi.fn().mockResolvedValue({ id: '123' }),
      transitionStatus: vi.fn().mockResolvedValue({ id: '123' }),
    },
    imageStore: { store: vi.fn().mockResolvedValue({ imageKey: 'prescriptions/42/fake.jpg' }) },
    publisher: { publish: vi.fn().mockResolvedValue(undefined) },
    ...overrides,
  };
}

function buildParams(overrides = {}) {
  return {
    telegramId: '99',
    photoSize: { file_id: 'file-1', file_size: 1024 },
    downloadPhoto: vi.fn().mockResolvedValue(JPEG_BUFFER),
    rateLimiter: { isAllowed: vi.fn().mockReturnValue(true) },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    deps: buildDeps(),
    ...overrides,
  };
}

describe('ingestPrescriptionPhoto', () => {
  let params;

  beforeEach(() => {
    params = buildParams();
  });

  it('creates the user, stores the image, records the row, and publishes', async () => {
    const result = await ingestPrescriptionPhoto(params);

    expect(result).toEqual({ ok: true, prescriptionId: '123' });
    expect(params.deps.users.ensure).toHaveBeenCalledWith({
      telegramId: '99',
      timezone: 'Asia/Manila',
    });
    expect(params.deps.imageStore.store).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: '42',
        fileType: expect.objectContaining({ mime: 'image/jpeg', ext: 'jpg' }),
      }),
    );
    expect(params.deps.prescriptions.create).toHaveBeenCalledWith({
      userId: '42',
      imageKey: 'prescriptions/42/fake.jpg',
    });
  });

  it('publishes a pointer event carrying no image bytes or extracted text', async () => {
    await ingestPrescriptionPhoto(params);

    const [routingKey, event] = params.deps.publisher.publish.mock.calls[0];
    expect(routingKey).toBe(ROUTING_KEYS.PRESCRIPTION_UPLOADED);
    expect(event).toMatchObject({
      prescriptionId: '123',
      userId: '42',
      telegramId: '99',
      imageKey: 'prescriptions/42/fake.jpg',
      contentType: 'image/jpeg',
    });
    expect(event.eventId).toEqual(expect.any(String));
  });

  it('keys the image off the internal user id, not the Telegram id', async () => {
    await ingestPrescriptionPhoto(params);

    expect(params.deps.imageStore.store.mock.calls[0][0].userId).toBe('42');
  });

  it('rejects without downloading when the rate limit is exceeded', async () => {
    params = buildParams({ rateLimiter: { isAllowed: vi.fn().mockReturnValue(false) } });

    const result = await ingestPrescriptionPhoto(params);

    expect(result).toEqual({ ok: false, reason: 'rate_limited' });
    expect(params.downloadPhoto).not.toHaveBeenCalled();
  });

  it('rejects without downloading when the claimed file_size is over the max', async () => {
    params = buildParams({ photoSize: { file_id: 'file-1', file_size: MAX_FILE_SIZE_BYTES + 1 } });

    const result = await ingestPrescriptionPhoto(params);

    expect(result).toEqual({ ok: false, reason: 'too_large' });
    expect(params.downloadPhoto).not.toHaveBeenCalled();
  });

  it('rejects if the actual downloaded size exceeds the max, even when file_size was missing', async () => {
    params = buildParams({
      photoSize: { file_id: 'file-1' },
      downloadPhoto: vi.fn().mockResolvedValue(Buffer.alloc(MAX_FILE_SIZE_BYTES + 1)),
    });

    expect(await ingestPrescriptionPhoto(params)).toEqual({ ok: false, reason: 'too_large' });
  });

  it('rejects content whose real type is not an allowed image, regardless of any claimed type', async () => {
    params = buildParams({ downloadPhoto: vi.fn().mockResolvedValue(Buffer.from('not an image')) });

    expect(await ingestPrescriptionPhoto(params)).toEqual({ ok: false, reason: 'invalid_type' });
  });

  it('reports processing_failed and logs when the download itself fails', async () => {
    params = buildParams({ downloadPhoto: vi.fn().mockRejectedValue(new Error('network error')) });

    const result = await ingestPrescriptionPhoto(params);

    expect(result).toEqual({ ok: false, reason: 'processing_failed' });
    expect(params.logger.error).toHaveBeenCalledWith(
      'photo_download_failed',
      expect.objectContaining({ telegramId: '99', errorMessage: 'network error' }),
    );
    expect(params.deps.users.ensure).not.toHaveBeenCalled();
  });

  it('does not create a row when storing the image fails', async () => {
    params = buildParams();
    params.deps.imageStore.store.mockRejectedValue(new Error('store exploded'));

    const result = await ingestPrescriptionPhoto(params);

    expect(result).toEqual({ ok: false, reason: 'processing_failed' });
    expect(params.deps.prescriptions.create).not.toHaveBeenCalled();
    expect(params.deps.publisher.publish).not.toHaveBeenCalled();
  });

  it('marks the row failed when the publish fails, so it is not left looking in progress', async () => {
    params = buildParams();
    params.deps.publisher.publish.mockRejectedValue(new Error('broker down'));

    const result = await ingestPrescriptionPhoto(params);

    expect(result).toEqual({ ok: false, reason: 'processing_failed' });
    expect(params.deps.prescriptions.transitionStatus).toHaveBeenCalledWith({
      id: '123',
      userId: '42',
      from: PRESCRIPTION_STATUS.UPLOADED,
      to: PRESCRIPTION_STATUS.FAILED,
    });
  });

  it('still reports processing_failed if marking the row failed also fails', async () => {
    params = buildParams();
    params.deps.publisher.publish.mockRejectedValue(new Error('broker down'));
    params.deps.prescriptions.transitionStatus.mockRejectedValue(new Error('database down'));

    expect(await ingestPrescriptionPhoto(params)).toEqual({ ok: false, reason: 'processing_failed' });
  });
});
