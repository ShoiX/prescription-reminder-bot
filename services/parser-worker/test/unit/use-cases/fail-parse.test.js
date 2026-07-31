import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { createFailParse } from '../../../src/use-cases/fail-parse.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

let prescriptions;
let publishParsed;

beforeEach(() => {
  prescriptions = { transitionStatus: vi.fn() };
  publishParsed = vi.fn().mockResolvedValue(undefined);
});

const run = (params) => createFailParse({ prescriptions, publishParsed, logger })(params);

describe('failParse', () => {
  it('marks the row failed, records why, and announces it', async () => {
    prescriptions.transitionStatus.mockResolvedValue({ id: '123', user_id: '42', telegram_id: '99' });

    await run({
      prescriptionId: '123',
      from: PRESCRIPTION_STATUS.SIG_REQUESTED,
      stage: 'sig',
      code: 'sagemaker_error',
    });

    const call = prescriptions.transitionStatus.mock.calls[0][0];
    expect(call).toMatchObject({
      id: '123',
      from: PRESCRIPTION_STATUS.SIG_REQUESTED,
      to: PRESCRIPTION_STATUS.FAILED,
    });
    expect(call.merge.failure).toEqual({ stage: 'sig', code: 'sagemaker_error' });
    expect(publishParsed).toHaveBeenCalledWith({ row: expect.any(Object), outcome: 'failed' });
  });

  it('tries each in-flight status when the caller does not know which one applies', async () => {
    prescriptions.transitionStatus
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: '123', user_id: '42', telegram_id: '99' });

    await run({ prescriptionId: '123', stage: 'sig', code: 'timed_out' });

    expect(prescriptions.transitionStatus.mock.calls.map(([{ from }]) => from)).toEqual([
      PRESCRIPTION_STATUS.OCR_REQUESTED,
      PRESCRIPTION_STATUS.SIG_REQUESTED,
    ]);
    expect(publishParsed).toHaveBeenCalledTimes(1);
  });

  it('stops after the first status that matches', async () => {
    prescriptions.transitionStatus.mockResolvedValue({ id: '123', user_id: '42', telegram_id: '99' });

    await run({ prescriptionId: '123', stage: 'ocr', code: 'timed_out' });

    expect(prescriptions.transitionStatus).toHaveBeenCalledTimes(1);
  });

  it('announces nothing when the row had already left the pipeline', async () => {
    prescriptions.transitionStatus.mockResolvedValue(null);

    await run({ prescriptionId: '123', stage: 'sig', code: 'sagemaker_error' });

    expect(publishParsed).not.toHaveBeenCalled();
  });
});
