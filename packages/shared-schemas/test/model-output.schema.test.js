import { describe, expect, it } from 'vitest';
import { modelOutputSchema } from '../src/model-output.schema.js';

const medication = (medicine) => ({
  medicine,
  schedule: { kind: 'fixed_times', times: ['08:00', '20:00'] },
});

describe('modelOutputSchema', () => {
  it('accepts an ok envelope with one medication', () => {
    expect(
      modelOutputSchema.safeParse({ status: 'ok', medications: [medication('Amoxicillin 500mg')] })
        .success,
    ).toBe(true);
  });

  it('accepts an ok envelope with several medications', () => {
    const parsed = modelOutputSchema.parse({
      status: 'ok',
      medications: [medication('Amoxicillin 500mg'), medication('Ibuprofen 400mg')],
    });

    expect(parsed.medications).toHaveLength(2);
  });

  it('accepts both non-ok statuses', () => {
    expect(modelOutputSchema.safeParse({ status: 'no_sig_found', reason: 'no sig' }).success).toBe(true);
    expect(modelOutputSchema.safeParse({ status: 'unreadable', reason: 'blurry' }).success).toBe(true);
  });

  it('accepts a non-ok status without a reason', () => {
    expect(modelOutputSchema.safeParse({ status: 'unreadable' }).success).toBe(true);
  });

  it('rejects an ok envelope with no medications — nothing to confirm is not "ok"', () => {
    expect(modelOutputSchema.safeParse({ status: 'ok', medications: [] }).success).toBe(false);
  });

  it('rejects an unbounded medications array', () => {
    const medications = Array.from({ length: 21 }, (_, i) => medication(`Drug ${i}`));
    expect(modelOutputSchema.safeParse({ status: 'ok', medications }).success).toBe(false);
  });

  it('rejects an oversized medicine name', () => {
    expect(
      modelOutputSchema.safeParse({ status: 'ok', medications: [medication('x'.repeat(201))] })
        .success,
    ).toBe(false);
  });

  it('rejects an empty medicine name', () => {
    expect(modelOutputSchema.safeParse({ status: 'ok', medications: [medication('')] }).success).toBe(
      false,
    );
  });

  it('rejects an unknown status', () => {
    expect(modelOutputSchema.safeParse({ status: 'maybe', medications: [] }).success).toBe(false);
  });

  it('rejects a medication whose schedule is invalid', () => {
    expect(
      modelOutputSchema.safeParse({
        status: 'ok',
        medications: [{ medicine: 'Amoxicillin 500mg', schedule: { kind: 'fixed_times', times: ['8am'] } }],
      }).success,
    ).toBe(false);
  });

  it('strips unknown keys so a stray model field does not fail an otherwise good parse', () => {
    const parsed = modelOutputSchema.parse({
      status: 'ok',
      medications: [medication('Amoxicillin 500mg')],
      notes: 'ignore me',
    });

    expect(parsed).not.toHaveProperty('notes');
  });
});
