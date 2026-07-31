import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPrescriptionImageStore } from '../../../src/storage/prescription-image-store.js';

// The store is a factory taking its config as arguments, so unlike before
// no process.env has to be set before importing it.
const s3Mock = mockClient(S3Client);

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const buildStore = () =>
  createPrescriptionImageStore({
    region: 'us-east-1',
    bucket: 'test-bucket',
    credentials: { accessKeyId: 'test-access-key', secretAccessKey: 'test-secret-key' },
    logger,
  });

describe('store', () => {
  beforeEach(() => {
    s3Mock.reset();
    logger.info.mockClear();
  });

  it('uploads the buffer with the right bucket, content type, and a per-user key', async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    const buffer = Buffer.from('fake image bytes');

    const { imageKey } = await buildStore().store({
      userId: '42',
      buffer,
      fileType: { mime: 'image/png', ext: 'png' },
    });

    expect(imageKey).toMatch(/^prescriptions\/42\/\d+-[0-9a-f-]+\.png$/);

    const calls = s3Mock.commandCalls(PutObjectCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0].args[0].input).toEqual({
      Bucket: 'test-bucket',
      Key: imageKey,
      Body: buffer,
      ContentType: 'image/png',
      ServerSideEncryption: 'AES256',
    });
    expect(logger.info).toHaveBeenCalledWith(
      'uploaded_to_s3',
      expect.objectContaining({ userId: '42', imageKey }),
    );
  });

  it('encrypts at rest explicitly rather than relying on the bucket default', async () => {
    s3Mock.on(PutObjectCommand).resolves({});

    await buildStore().store({
      userId: '42',
      buffer: Buffer.from('x'),
      fileType: { mime: 'image/jpeg', ext: 'jpg' },
    });

    expect(s3Mock.commandCalls(PutObjectCommand)[0].args[0].input.ServerSideEncryption).toBe('AES256');
  });

  it('propagates an S3 failure rather than swallowing it', async () => {
    s3Mock.on(PutObjectCommand).rejects(new Error('access denied'));

    await expect(
      buildStore().store({
        userId: '42',
        buffer: Buffer.from('x'),
        fileType: { mime: 'image/jpeg', ext: 'jpg' },
      }),
    ).rejects.toThrow('access denied');
  });
});

describe('remove', () => {
  beforeEach(() => {
    s3Mock.reset();
  });

  it('deletes the single object', async () => {
    s3Mock.on(DeleteObjectCommand).resolves({});

    await buildStore().remove({ imageKey: 'prescriptions/42/x.jpg' });

    expect(s3Mock.commandCalls(DeleteObjectCommand)[0].args[0].input).toEqual({
      Bucket: 'test-bucket',
      Key: 'prescriptions/42/x.jpg',
    });
  });
});

describe('removeUserPrefix', () => {
  beforeEach(() => {
    s3Mock.reset();
  });

  it('deletes every object under the user’s prefix', async () => {
    s3Mock.on(ListObjectsV2Command).resolves({
      Contents: [{ Key: 'prescriptions/42/a.jpg' }, { Key: 'prescriptions/42/b.jpg' }],
      IsTruncated: false,
    });
    s3Mock.on(DeleteObjectsCommand).resolves({});

    const { deleted } = await buildStore().removeUserPrefix({ userId: '42' });

    expect(deleted).toBe(2);
    expect(s3Mock.commandCalls(ListObjectsV2Command)[0].args[0].input.Prefix).toBe('prescriptions/42/');
    expect(s3Mock.commandCalls(DeleteObjectsCommand)[0].args[0].input.Delete.Objects).toEqual([
      { Key: 'prescriptions/42/a.jpg' },
      { Key: 'prescriptions/42/b.jpg' },
    ]);
  });

  it('follows pagination so a large history is fully deleted', async () => {
    s3Mock
      .on(ListObjectsV2Command)
      .resolvesOnce({ Contents: [{ Key: 'a' }], IsTruncated: true, NextContinuationToken: 'next' })
      .resolvesOnce({ Contents: [{ Key: 'b' }], IsTruncated: false });
    s3Mock.on(DeleteObjectsCommand).resolves({});

    const { deleted } = await buildStore().removeUserPrefix({ userId: '42' });

    expect(deleted).toBe(2);
    expect(s3Mock.commandCalls(ListObjectsV2Command)[1].args[0].input.ContinuationToken).toBe('next');
  });

  it('does not issue a delete when the user has no images', async () => {
    s3Mock.on(ListObjectsV2Command).resolves({ Contents: [], IsTruncated: false });

    const { deleted } = await buildStore().removeUserPrefix({ userId: '42' });

    expect(deleted).toBe(0);
    expect(s3Mock.commandCalls(DeleteObjectsCommand)).toHaveLength(0);
  });
});
