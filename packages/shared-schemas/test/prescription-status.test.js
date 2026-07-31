import { describe, expect, it } from 'vitest';
import {
  IN_FLIGHT_STATUSES,
  PRESCRIPTION_STATUS,
  prescriptionStatusSchema,
} from '../src/prescription-status.js';

describe('PRESCRIPTION_STATUS', () => {
  it('is frozen so a service cannot mutate the shared vocabulary', () => {
    expect(Object.isFrozen(PRESCRIPTION_STATUS)).toBe(true);
  });

  it('has no duplicate values', () => {
    const values = Object.values(PRESCRIPTION_STATUS);
    expect(new Set(values).size).toBe(values.length);
  });
});

describe('IN_FLIGHT_STATUSES', () => {
  it('covers exactly the states where an inference is outstanding', () => {
    expect([...IN_FLIGHT_STATUSES]).toEqual([
      PRESCRIPTION_STATUS.OCR_REQUESTED,
      PRESCRIPTION_STATUS.SIG_REQUESTED,
    ]);
  });
});

describe('prescriptionStatusSchema', () => {
  it('accepts every defined status', () => {
    for (const status of Object.values(PRESCRIPTION_STATUS)) {
      expect(prescriptionStatusSchema.safeParse(status).success).toBe(true);
    }
  });

  it('rejects a status outside the vocabulary', () => {
    expect(prescriptionStatusSchema.safeParse('pending').success).toBe(false);
  });
});
