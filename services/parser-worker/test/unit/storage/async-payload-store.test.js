import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { CopyObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createAsyncPayloadStore } from '../../../src/storage/async-payload-store.js';

const s3Mock = mockClient(S3Client);
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const buildStore = () =>
  createAsyncPayloadStore({
    client: new S3Client({ region: 'ap-southeast-1' }),
    sourceBucket: 'image-bucket',
    asyncBucket: 'async-bucket',
    logger,
  });

const jsonBody = (value) => ({
  Body: { transformToString: async () => JSON.stringify(value) },
});

describe('copyImageToAsyncInput', () => {
  beforeEach(() => {
    s3Mock.reset();
    s3Mock.on(CopyObjectCommand).resolves({});
  });

  it('copies server-side into the async bucket under a deterministic key', async () => {
    const { inputKey } = await buildStore().copyImageToAsyncInput({
      prescriptionId: '123',
      imageKey: 'prescriptions/42/photo.jpg',
      contentType: 'image/jpeg',
    });

    expect(inputKey).toBe('input/prescriptions/123/source.jpeg');
    expect(s3Mock.commandCalls(CopyObjectCommand)[0].args[0].input).toMatchObject({
      Bucket: 'async-bucket',
      Key: 'input/prescriptions/123/source.jpeg',
      CopySource: 'image-bucket/prescriptions/42/photo.jpg',
      ServerSideEncryption: 'AES256',
    });
  });

  it('produces the same key on a redelivery, so the copy is idempotent', async () => {
    const store = buildStore();
    const first = await store.copyImageToAsyncInput({
      prescriptionId: '123',
      imageKey: 'prescriptions/42/photo.jpg',
      contentType: 'image/jpeg',
    });
    const second = await store.copyImageToAsyncInput({
      prescriptionId: '123',
      imageKey: 'prescriptions/42/photo.jpg',
      contentType: 'image/jpeg',
    });

    expect(first.inputKey).toBe(second.inputKey);
  });

  it('never downloads the image — the copy is server-side', async () => {
    await buildStore().copyImageToAsyncInput({
      prescriptionId: '123',
      imageKey: 'prescriptions/42/photo.jpg',
      contentType: 'image/png',
    });

    expect(s3Mock.commandCalls(GetObjectCommand)).toHaveLength(0);
  });
});

describe('readJsonObject', () => {
  beforeEach(() => {
    s3Mock.reset();
  });

  it('reads and parses an object inside the expected prefix', async () => {
    s3Mock.on(GetObjectCommand).resolves(jsonBody({ status: 'ok' }));

    const result = await buildStore().readJsonObject({
      s3Uri: 's3://async-bucket/output/medgemma/abc.out',
      expectedKeyPrefix: 'output/medgemma/',
    });

    expect(result).toEqual({ status: 'ok' });
    expect(s3Mock.commandCalls(GetObjectCommand)[0].args[0].input).toEqual({
      Bucket: 'async-bucket',
      Key: 'output/medgemma/abc.out',
    });
  });

  it('refuses to read from another bucket, even if asked', async () => {
    await expect(
      buildStore().readJsonObject({
        s3Uri: 's3://attacker-bucket/output/medgemma/abc.out',
        expectedKeyPrefix: 'output/medgemma/',
      }),
    ).rejects.toThrow(/unexpected bucket/);

    expect(s3Mock.commandCalls(GetObjectCommand)).toHaveLength(0);
  });

  it('refuses to read outside the expected prefix', async () => {
    await expect(
      buildStore().readJsonObject({
        s3Uri: 's3://async-bucket/input/prescriptions/123/source.jpg',
        expectedKeyPrefix: 'output/medgemma/',
      }),
    ).rejects.toThrow(/unexpected prefix/);
  });

  it('refuses an object larger than the cap, before parsing it', async () => {
    s3Mock.on(GetObjectCommand).resolves({ ContentLength: 5 * 1024 * 1024, ...jsonBody({}) });

    await expect(
      buildStore().readJsonObject({
        s3Uri: 's3://async-bucket/output/medgemma/abc.out',
        expectedKeyPrefix: 'output/medgemma/',
      }),
    ).rejects.toThrow(/larger than the allowed maximum/);
  });

  it('reports invalid JSON without quoting the offending content', async () => {
    s3Mock.on(GetObjectCommand).resolves({
      Body: { transformToString: async () => '{"raw_text": "amoxicillin 500mg' },
    });

    await expect(
      buildStore().readJsonObject({
        s3Uri: 's3://async-bucket/output/medgemma/abc.out',
        expectedKeyPrefix: 'output/medgemma/',
      }),
    ).rejects.toThrow(/^model output was not valid JSON$/);
  });
});
