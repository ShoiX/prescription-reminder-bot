import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

// storePrescriptionImage reads its AWS config at module-load time (fails
// fast at boot, like the Telegram env vars) — these must be set before
// the dynamic import below.
process.env.AWS_REGION = 'us-east-1';
process.env.S3_BUCKET_NAME = 'test-bucket';
process.env.AWS_ACCESS_KEY_ID = 'test-access-key';
process.env.AWS_SECRET_ACCESS_KEY = 'test-secret-key';

const s3Mock = mockClient(S3Client);

const { storePrescriptionImage } = await import('../../../src/storage/prescription-image-store.js');

describe('storePrescriptionImage', () => {
  beforeEach(() => {
    s3Mock.reset();
  });

  it('uploads the buffer to S3 with the correct bucket, content type, and a per-user key', async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    const logger = { info: vi.fn(), error: vi.fn() };
    const buffer = Buffer.from('fake image bytes');

    const { imageKey } = await storePrescriptionImage({
      userId: 42,
      buffer,
      fileType: { mime: 'image/png', ext: 'png' },
      logger,
    });

    expect(imageKey).toMatch(/^prescriptions\/42\/\d+-[0-9a-f-]+\.png$/);

    const calls = s3Mock.commandCalls(PutObjectCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0].args[0].input).toEqual({
      Bucket: 'test-bucket',
      Key: imageKey,
      Body: buffer,
      ContentType: 'image/png',
    });
    expect(logger.info).toHaveBeenCalledWith('uploaded_to_s3', expect.objectContaining({ userId: 42, imageKey }));
  });

  it('propagates an S3 failure rather than swallowing it', async () => {
    s3Mock.on(PutObjectCommand).rejects(new Error('access denied'));
    const logger = { info: vi.fn(), error: vi.fn() };

    await expect(
      storePrescriptionImage({
        userId: 42,
        buffer: Buffer.from('x'),
        fileType: { mime: 'image/jpeg', ext: 'jpg' },
        logger,
      }),
    ).rejects.toThrow('access denied');
  });
});
