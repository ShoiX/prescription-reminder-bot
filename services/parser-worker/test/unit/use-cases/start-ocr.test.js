import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { createStartOcr } from '../../../src/use-cases/start-ocr.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const event = {
  eventId: 'e-1',
  prescriptionId: '123',
  userId: '42',
  telegramId: '99',
  imageKey: 'prescriptions/42/photo.jpg',
  contentType: 'image/jpeg',
};

let prescriptions;
let payloadStore;
let invoker;

beforeEach(() => {
  prescriptions = {
    transitionStatus: vi.fn().mockResolvedValue({ id: '123', user_id: '42', telegram_id: '99' }),
  };
  payloadStore = {
    copyImageToAsyncInput: vi.fn().mockResolvedValue({ inputKey: 'input/prescriptions/123/source.jpeg' }),
  };
  invoker = { invokeOcr: vi.fn().mockResolvedValue({ inferenceId: 'rx-123-ocr' }) };
});

const run = () => createStartOcr({ prescriptions, payloadStore, invoker, logger })(event);

describe('startOcr', () => {
  it('claims the prescription, copies the image, then invokes', async () => {
    await run();

    expect(prescriptions.transitionStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        id: '123',
        from: PRESCRIPTION_STATUS.UPLOADED,
        to: PRESCRIPTION_STATUS.OCR_REQUESTED,
      }),
    );
    expect(payloadStore.copyImageToAsyncInput).toHaveBeenCalledWith({
      prescriptionId: '123',
      imageKey: 'prescriptions/42/photo.jpg',
      contentType: 'image/jpeg',
    });
    expect(invoker.invokeOcr).toHaveBeenCalledWith({
      prescriptionId: '123',
      inputKey: 'input/prescriptions/123/source.jpeg',
      contentType: 'image/jpeg',
    });
  });

  it('records the inference id in the same statement as the claim', async () => {
    await run();

    expect(prescriptions.transitionStatus.mock.calls[0][0].merge).toEqual({
      ocrInferenceId: 'rx-123-ocr',
    });
  });

  it('does nothing at all when another delivery already claimed it', async () => {
    prescriptions.transitionStatus.mockResolvedValue(null);

    await run();

    expect(payloadStore.copyImageToAsyncInput).not.toHaveBeenCalled();
    expect(invoker.invokeOcr).not.toHaveBeenCalled();
  });

  it('rolls the status back and rethrows when the copy fails', async () => {
    payloadStore.copyImageToAsyncInput.mockRejectedValue(new Error('access denied'));

    await expect(run()).rejects.toThrow('access denied');

    expect(prescriptions.transitionStatus).toHaveBeenLastCalledWith({
      id: '123',
      from: PRESCRIPTION_STATUS.OCR_REQUESTED,
      to: PRESCRIPTION_STATUS.UPLOADED,
    });
  });

  it('rolls the status back and rethrows when the invoke fails, so the retry can try again', async () => {
    invoker.invokeOcr.mockRejectedValue(new Error('throttled'));

    await expect(run()).rejects.toThrow('throttled');

    expect(prescriptions.transitionStatus).toHaveBeenLastCalledWith({
      id: '123',
      from: PRESCRIPTION_STATUS.OCR_REQUESTED,
      to: PRESCRIPTION_STATUS.UPLOADED,
    });
  });
});
