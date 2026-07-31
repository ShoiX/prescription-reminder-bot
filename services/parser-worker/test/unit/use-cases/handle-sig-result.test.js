import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { createHandleSigResult } from '../../../src/use-cases/handle-sig-result.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const OK_ENVELOPE = {
  status: 'ok',
  medications: [
    { medicine: 'Amoxicillin 500mg', schedule: { kind: 'fixed_times', times: ['08:00', '20:00'] } },
  ],
};

const notification = {
  prescriptionId: '123',
  hop: 'sig',
  endpointName: 'prescription-bot-medgemma',
  invocationStatus: 'Completed',
  outputLocation: 's3://async-bucket/output/medgemma/abc.out',
  outputKey: 'output/medgemma/abc.out',
};

let prescriptions;
let payloadStore;
let publishParsed;
let failParse;

beforeEach(() => {
  logger.error.mockClear();
  prescriptions = {
    transitionStatus: vi.fn().mockResolvedValue({ id: '123', user_id: '42', telegram_id: '99' }),
    findById: vi.fn().mockResolvedValue(null),
  };
  payloadStore = { readJsonObject: vi.fn().mockResolvedValue(OK_ENVELOPE) };
  publishParsed = vi.fn().mockResolvedValue(undefined);
  failParse = vi.fn().mockResolvedValue(undefined);
});

const run = (overrides = {}) =>
  createHandleSigResult({
    prescriptions,
    payloadStore,
    publishParsed,
    failParse,
    sigOutputPrefix: 'output/medgemma/',
    logger,
  })({ ...notification, ...overrides });

describe('handleSigResult', () => {
  it('stores the parsed envelope and announces the result', async () => {
    await run();

    const claim = prescriptions.transitionStatus.mock.calls[0][0];
    expect(claim).toMatchObject({
      id: '123',
      from: PRESCRIPTION_STATUS.SIG_REQUESTED,
      to: PRESCRIPTION_STATUS.PARSED,
    });
    // The schedule keeps its wall-clock times exactly as the model wrote
    // them; only the schema version is filled in.
    expect(claim.merge.envelope).toEqual({
      status: 'ok',
      medications: [
        {
          medicine: 'Amoxicillin 500mg',
          schedule: { v: 1, kind: 'fixed_times', times: ['08:00', '20:00'] },
        },
      ],
    });
    expect(publishParsed).toHaveBeenCalledWith({ row: expect.any(Object), outcome: 'parsed' });
  });

  it('bounds the read to the medgemma output prefix', async () => {
    await run();

    expect(payloadStore.readJsonObject).toHaveBeenCalledWith({
      s3Uri: 's3://async-bucket/output/medgemma/abc.out',
      expectedKeyPrefix: 'output/medgemma/',
    });
  });

  it('persists only the validated envelope, dropping unknown model keys', async () => {
    payloadStore.readJsonObject.mockResolvedValue({ ...OK_ENVELOPE, confidence: 0.42 });

    await run();

    expect(prescriptions.transitionStatus.mock.calls[0][0].merge.envelope).not.toHaveProperty('confidence');
  });

  it.each([
    ['no_sig_found', 'no_sig_found'],
    ['unreadable', 'unreadable'],
  ])('routes a %s envelope to unparseable with the matching outcome', async (status, outcome) => {
    payloadStore.readJsonObject.mockResolvedValue({ status, reason: 'blurry' });

    await run();

    expect(prescriptions.transitionStatus.mock.calls[0][0].to).toBe(PRESCRIPTION_STATUS.UNPARSEABLE);
    expect(publishParsed).toHaveBeenCalledWith({ row: expect.any(Object), outcome });
  });

  it('fails the parse when the envelope does not validate', async () => {
    payloadStore.readJsonObject.mockResolvedValue({ status: 'ok', medications: [] });

    await run();

    expect(failParse).toHaveBeenCalledWith({
      prescriptionId: '123',
      from: PRESCRIPTION_STATUS.SIG_REQUESTED,
      stage: 'sig',
      code: 'invalid_envelope',
    });
    expect(publishParsed).not.toHaveBeenCalled();
  });

  it('logs a fixed code rather than the validation error, which would quote model output', async () => {
    payloadStore.readJsonObject.mockResolvedValue({
      status: 'ok',
      medications: [{ medicine: 'Amoxicillin 500mg', schedule: { kind: 'nonsense' } }],
    });

    await run();

    const [, fields] = logger.error.mock.calls[0];
    expect(fields.errorMessage).toBe('model_output_schema_invalid');
    expect(JSON.stringify(fields)).not.toContain('Amoxicillin');
  });

  it('fails the parse when the sig invocation itself failed', async () => {
    await run({ invocationStatus: 'Failed', outputLocation: null, outputKey: null });

    expect(payloadStore.readJsonObject).not.toHaveBeenCalled();
    expect(failParse).toHaveBeenCalledWith(
      expect.objectContaining({ stage: 'sig', code: 'sagemaker_error' }),
    );
  });

  it('re-publishes and stops when the row was already written but never announced', async () => {
    prescriptions.transitionStatus.mockResolvedValue(null);
    prescriptions.findById.mockResolvedValue({
      id: '123',
      user_id: '42',
      telegram_id: '99',
      status: PRESCRIPTION_STATUS.PARSED,
      raw_extraction: { envelope: OK_ENVELOPE },
    });

    await run();

    expect(publishParsed).toHaveBeenCalledWith({ row: expect.any(Object), outcome: 'parsed' });
  });

  it('re-publishes the stored outcome, not a guessed one', async () => {
    prescriptions.transitionStatus.mockResolvedValue(null);
    prescriptions.findById.mockResolvedValue({
      id: '123',
      user_id: '42',
      telegram_id: '99',
      status: PRESCRIPTION_STATUS.UNPARSEABLE,
      raw_extraction: { envelope: { status: 'unreadable', reason: 'blurry' } },
    });

    await run();

    expect(publishParsed).toHaveBeenCalledWith({ row: expect.any(Object), outcome: 'unreadable' });
  });

  it('ignores a result for a row that has moved somewhere unexpected', async () => {
    prescriptions.transitionStatus.mockResolvedValue(null);
    prescriptions.findById.mockResolvedValue({ id: '123', status: PRESCRIPTION_STATUS.FAILED });

    await run();

    expect(publishParsed).not.toHaveBeenCalled();
  });
});
