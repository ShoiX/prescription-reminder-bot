import { describe, expect, it } from 'vitest';
import { DELIVERY_GRACE_MS, DOSE_STATUS, doseStatusSchema } from '../src/dose-status.js';

describe('DOSE_STATUS', () => {
  it('is frozen so a service cannot mutate the shared vocabulary', () => {
    expect(Object.isFrozen(DOSE_STATUS)).toBe(true);
  });

  it('has exactly two states — a claimed step would allow duplicate sends', () => {
    expect(Object.values(DOSE_STATUS)).toEqual(['pending', 'sent']);
  });
});

describe('doseStatusSchema', () => {
  it('accepts both defined statuses', () => {
    for (const status of Object.values(DOSE_STATUS)) {
      expect(doseStatusSchema.safeParse(status).success).toBe(true);
    }
  });

  it('rejects statuses that were considered and deliberately left out', () => {
    for (const status of ['claimed', 'missed', 'failed', 'taken']) {
      expect(doseStatusSchema.safeParse(status).success).toBe(false);
    }
  });
});

describe('DELIVERY_GRACE_MS', () => {
  it('is two hours', () => {
    expect(DELIVERY_GRACE_MS).toBe(2 * 60 * 60 * 1000);
  });
});
