import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_FILE_SIZE_BYTES } from '../../../src/security/upload-guard.js';

const storePrescriptionImageMock = vi.fn();
const publishPrescriptionUploadedMock = vi.fn();

vi.mock('../../../src/storage/prescription-image-store.js', () => ({
  storePrescriptionImage: storePrescriptionImageMock,
}));
vi.mock('../../../src/messaging/publish-prescription-uploaded.js', () => ({
  publishPrescriptionUploaded: publishPrescriptionUploadedMock,
}));

const { ingestPrescriptionPhoto } = await import('../../../src/use-cases/ingest-prescription-photo.js');

const JPEG_BUFFER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

function buildParams(overrides = {}) {
  return {
    userId: 42,
    photoSize: { file_id: 'file-1', file_size: 1024 },
    downloadPhoto: vi.fn().mockResolvedValue(JPEG_BUFFER),
    rateLimiter: { isAllowed: vi.fn().mockReturnValue(true) },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    ...overrides,
  };
}

describe('ingestPrescriptionPhoto', () => {
  beforeEach(() => {
    storePrescriptionImageMock.mockReset().mockResolvedValue({ imageKey: 'prescriptions/42/fake.jpg' });
    publishPrescriptionUploadedMock.mockReset().mockResolvedValue(undefined);
  });

  it('succeeds on a valid photo: strips EXIF, stores, and publishes', async () => {
    const params = buildParams();

    const result = await ingestPrescriptionPhoto(params);

    expect(result).toEqual({ ok: true, imageKey: 'prescriptions/42/fake.jpg' });
    expect(storePrescriptionImageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 42,
        logger: params.logger,
        fileType: expect.objectContaining({ mime: 'image/jpeg', ext: 'jpg' }),
      }),
    );
    expect(publishPrescriptionUploadedMock).toHaveBeenCalledWith({
      userId: 42,
      imageKey: 'prescriptions/42/fake.jpg',
      logger: params.logger,
    });
  });

  it('rejects without downloading when the rate limit is exceeded', async () => {
    const params = buildParams({ rateLimiter: { isAllowed: vi.fn().mockReturnValue(false) } });

    const result = await ingestPrescriptionPhoto(params);

    expect(result).toEqual({ ok: false, reason: 'rate_limited' });
    expect(params.downloadPhoto).not.toHaveBeenCalled();
  });

  it('rejects without downloading when the claimed file_size is over the max', async () => {
    const params = buildParams({ photoSize: { file_id: 'file-1', file_size: MAX_FILE_SIZE_BYTES + 1 } });

    const result = await ingestPrescriptionPhoto(params);

    expect(result).toEqual({ ok: false, reason: 'too_large' });
    expect(params.downloadPhoto).not.toHaveBeenCalled();
  });

  it('rejects if the actual downloaded size exceeds the max, even when file_size was missing', async () => {
    const oversizedBuffer = Buffer.alloc(MAX_FILE_SIZE_BYTES + 1);
    const params = buildParams({
      photoSize: { file_id: 'file-1' },
      downloadPhoto: vi.fn().mockResolvedValue(oversizedBuffer),
    });

    const result = await ingestPrescriptionPhoto(params);

    expect(result).toEqual({ ok: false, reason: 'too_large' });
  });

  it('rejects content whose real type is not an allowed image, regardless of any claimed type', async () => {
    const params = buildParams({ downloadPhoto: vi.fn().mockResolvedValue(Buffer.from('not an image')) });

    const result = await ingestPrescriptionPhoto(params);

    expect(result).toEqual({ ok: false, reason: 'invalid_type' });
  });

  it('reports processing_failed and logs when the download itself fails', async () => {
    const params = buildParams({ downloadPhoto: vi.fn().mockRejectedValue(new Error('network error')) });

    const result = await ingestPrescriptionPhoto(params);

    expect(result).toEqual({ ok: false, reason: 'processing_failed' });
    expect(params.logger.error).toHaveBeenCalledWith(
      'photo_download_failed',
      expect.objectContaining({ userId: 42, errorMessage: 'network error' }),
    );
  });

  it('reports processing_failed and logs when storing fails', async () => {
    storePrescriptionImageMock.mockRejectedValue(new Error('store exploded'));
    const params = buildParams();

    const result = await ingestPrescriptionPhoto(params);

    expect(result).toEqual({ ok: false, reason: 'processing_failed' });
    expect(params.logger.error).toHaveBeenCalledWith(
      'photo_processing_failed',
      expect.objectContaining({ userId: 42, errorMessage: 'store exploded' }),
    );
    expect(publishPrescriptionUploadedMock).not.toHaveBeenCalled();
  });
});
