import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import {
  InvokeEndpointAsyncCommand,
  SageMakerRuntimeClient,
} from '@aws-sdk/client-sagemaker-runtime';
import { createAsyncInvoker } from '../../../src/sagemaker/async-invoker.js';

const sagemakerMock = mockClient(SageMakerRuntimeClient);
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const buildInvoker = () =>
  createAsyncInvoker({
    client: new SageMakerRuntimeClient({ region: 'ap-southeast-1' }),
    asyncBucket: 'async-bucket',
    ocrEndpointName: 'prescription-bot-paddleocr-vl',
    sigEndpointName: 'prescription-bot-medgemma',
    logger,
  });

const inputOf = () => sagemakerMock.commandCalls(InvokeEndpointAsyncCommand)[0].args[0].input;

describe('invokeOcr', () => {
  beforeEach(() => {
    sagemakerMock.reset();
    sagemakerMock.on(InvokeEndpointAsyncCommand).resolves({ OutputLocation: 's3://async-bucket/output/x' });
  });

  it('points the endpoint at the copied image in the async bucket', async () => {
    await buildInvoker().invokeOcr({
      prescriptionId: '123',
      inputKey: 'input/prescriptions/123/source.jpg',
      contentType: 'image/jpeg',
    });

    expect(inputOf()).toMatchObject({
      EndpointName: 'prescription-bot-paddleocr-vl',
      InputLocation: 's3://async-bucket/input/prescriptions/123/source.jpg',
      InferenceId: 'rx-123-ocr',
    });
  });

  it('forwards the sniffed image content type, which the container requires', async () => {
    await buildInvoker().invokeOcr({
      prescriptionId: '123',
      inputKey: 'input/prescriptions/123/source.png',
      contentType: 'image/png',
    });

    expect(inputOf().ContentType).toBe('image/png');
  });
});

describe('invokeSig', () => {
  beforeEach(() => {
    sagemakerMock.reset();
    sagemakerMock.on(InvokeEndpointAsyncCommand).resolves({ OutputLocation: 's3://async-bucket/output/y' });
  });

  it('passes the OCR output location straight through as its input', async () => {
    await buildInvoker().invokeSig({
      prescriptionId: '123',
      inputLocation: 's3://async-bucket/output/paddleocr-vl/abc.out',
    });

    expect(inputOf()).toMatchObject({
      EndpointName: 'prescription-bot-medgemma',
      InputLocation: 's3://async-bucket/output/paddleocr-vl/abc.out',
      InferenceId: 'rx-123-sig',
    });
  });

  it('sends exactly application/json, with no charset suffix', async () => {
    await buildInvoker().invokeSig({ prescriptionId: '123', inputLocation: 's3://async-bucket/output/x' });

    // The MedGemma container compares this with `!=`, so anything appended
    // turns every request into a 415 routed to the error topic. Asserted by
    // equality on purpose, not stringContaining.
    expect(inputOf().ContentType).toBe('application/json');
  });
});
