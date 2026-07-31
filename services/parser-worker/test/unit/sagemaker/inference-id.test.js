import { describe, expect, it } from 'vitest';
import { decodeInferenceId, encodeInferenceId, HOPS } from '../../../src/sagemaker/inference-id.js';

describe('encodeInferenceId', () => {
  it('builds an id for each hop', () => {
    expect(encodeInferenceId({ prescriptionId: '123', hop: HOPS.OCR })).toBe('rx-123-ocr');
    expect(encodeInferenceId({ prescriptionId: '123', hop: HOPS.SIG })).toBe('rx-123-sig');
  });

  it('stays inside SageMaker’s 64-character limit for a full-width id', () => {
    const id = encodeInferenceId({ prescriptionId: '9223372036854775807', hop: HOPS.SIG });
    expect(id.length).toBeLessThanOrEqual(64);
  });

  it('round-trips through decode', () => {
    const id = encodeInferenceId({ prescriptionId: '456', hop: HOPS.SIG });
    expect(decodeInferenceId(id)).toEqual({ prescriptionId: '456', hop: 'sig' });
  });
});

describe('decodeInferenceId', () => {
  it('returns null for anything this service did not mint', () => {
    for (const id of ['manual-test', 'rx-123', 'rx--ocr', 'rx-abc-ocr', 'rx-123-other', 'xrx-123-ocr', '']) {
      expect(decodeInferenceId(id)).toBeNull();
    }
  });

  it('returns null rather than throwing for a missing id', () => {
    expect(decodeInferenceId(undefined)).toBeNull();
  });

  it('is anchored, so a valid id embedded in a longer string is rejected', () => {
    expect(decodeInferenceId('rx-123-ocr\nrx-999-sig')).toBeNull();
  });
});
