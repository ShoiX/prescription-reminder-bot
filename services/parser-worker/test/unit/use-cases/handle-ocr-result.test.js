import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { createHandleOcrResult } from '../../../src/use-cases/handle-ocr-result.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const notification = {
  prescriptionId: '123',
  hop: 'ocr',
  endpointName: 'prescription-bot-paddleocr-vl',
  invocationStatus: 'Completed',
  outputLocation: 's3://async-bucket/output/paddleocr-vl/abc.out',
  outputKey: 'output/paddleocr-vl/abc.out',
};

let prescriptions;
let invoker;
let failParse;

beforeEach(() => {
  prescriptions = { transitionStatus: vi.fn().mockResolvedValue({ id: '123' }) };
  invoker = { invokeSig: vi.fn().mockResolvedValue({ inferenceId: 'rx-123-sig' }) };
  failParse = vi.fn().mockResolvedValue(undefined);
});

const run = (overrides = {}) =>
  createHandleOcrResult({ prescriptions, invoker, failParse, logger })({ ...notification, ...overrides });

describe('handleOcrResult', () => {
  it('forwards the OCR output location verbatim as the sig hop’s input', async () => {
    await run();

    expect(invoker.invokeSig).toHaveBeenCalledWith({
      prescriptionId: '123',
      inputLocation: 's3://async-bucket/output/paddleocr-vl/abc.out',
    });
  });

  it('never reads the OCR output, so extracted text does not enter this process', async () => {
    await run();

    // Only the URI is handled; there is no read step between the hops.
    expect(invoker.invokeSig.mock.calls[0][0]).toEqual({
      prescriptionId: '123',
      inputLocation: 's3://async-bucket/output/paddleocr-vl/abc.out',
    });
  });

  it('claims the transition before invoking', async () => {
    await run();

    expect(prescriptions.transitionStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        id: '123',
        from: PRESCRIPTION_STATUS.OCR_REQUESTED,
        to: PRESCRIPTION_STATUS.SIG_REQUESTED,
      }),
    );
  });

  it('does not invoke when another delivery already advanced the row', async () => {
    prescriptions.transitionStatus.mockResolvedValue(null);

    await run();

    expect(invoker.invokeSig).not.toHaveBeenCalled();
  });

  it('fails the parse when the OCR invocation itself failed', async () => {
    await run({ invocationStatus: 'Failed', outputLocation: null, outputKey: null });

    expect(invoker.invokeSig).not.toHaveBeenCalled();
    expect(failParse).toHaveBeenCalledWith({
      prescriptionId: '123',
      from: PRESCRIPTION_STATUS.OCR_REQUESTED,
      stage: 'ocr',
      code: 'sagemaker_error',
    });
  });

  it('fails the parse when a success notification carries no output location', async () => {
    await run({ outputLocation: null });

    expect(failParse).toHaveBeenCalled();
  });

  it('rolls back and rethrows when the sig invoke fails', async () => {
    invoker.invokeSig.mockRejectedValue(new Error('throttled'));

    await expect(run()).rejects.toThrow('throttled');

    expect(prescriptions.transitionStatus).toHaveBeenLastCalledWith({
      id: '123',
      from: PRESCRIPTION_STATUS.SIG_REQUESTED,
      to: PRESCRIPTION_STATUS.OCR_REQUESTED,
    });
  });
});
