import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { createSweepStaleParses } from '../../../src/use-cases/sweep-stale-parses.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const STALE_AFTER_MS = 2 * 3600_000;

let prescriptions;
let failParse;

beforeEach(() => {
  prescriptions = { findStale: vi.fn().mockResolvedValue([]) };
  failParse = vi.fn().mockResolvedValue(undefined);
});

const run = () =>
  createSweepStaleParses({ prescriptions, failParse, staleAfterMs: STALE_AFTER_MS, logger })();

describe('sweepStaleParses', () => {
  it('looks only at rows with an inference still outstanding', async () => {
    await run();

    expect(prescriptions.findStale).toHaveBeenCalledWith({
      statuses: [PRESCRIPTION_STATUS.OCR_REQUESTED, PRESCRIPTION_STATUS.SIG_REQUESTED],
      olderThanMs: STALE_AFTER_MS,
    });
  });

  it('does nothing when nothing is stuck', async () => {
    await run();

    expect(failParse).not.toHaveBeenCalled();
  });

  it('times out a row whose OCR result never arrived', async () => {
    prescriptions.findStale.mockResolvedValue([
      { id: '123', user_id: '42', telegram_id: '99', status: PRESCRIPTION_STATUS.OCR_REQUESTED },
    ]);

    await run();

    expect(failParse).toHaveBeenCalledWith({
      prescriptionId: '123',
      from: PRESCRIPTION_STATUS.OCR_REQUESTED,
      stage: 'ocr',
      code: 'timed_out',
    });
  });

  it('attributes the timeout to the sig stage when that is where it stalled', async () => {
    prescriptions.findStale.mockResolvedValue([
      { id: '123', user_id: '42', telegram_id: '99', status: PRESCRIPTION_STATUS.SIG_REQUESTED },
    ]);

    await run();

    expect(failParse).toHaveBeenCalledWith(expect.objectContaining({ stage: 'sig', code: 'timed_out' }));
  });

  it('sweeps every stale row it finds', async () => {
    prescriptions.findStale.mockResolvedValue([
      { id: '1', status: PRESCRIPTION_STATUS.OCR_REQUESTED },
      { id: '2', status: PRESCRIPTION_STATUS.SIG_REQUESTED },
      { id: '3', status: PRESCRIPTION_STATUS.OCR_REQUESTED },
    ]);

    await run();

    expect(failParse).toHaveBeenCalledTimes(3);
  });
});
