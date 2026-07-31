import { describe, expect, it } from 'vitest';
import { HHMM, durationSchema, scheduleSchema } from '../src/schedule.schema.js';

describe('HHMM', () => {
  it('accepts valid 24-hour wall-clock times', () => {
    for (const time of ['00:00', '08:30', '20:00', '23:59']) {
      expect(HHMM.safeParse(time).success).toBe(true);
    }
  });

  it('rejects out-of-range and malformed times', () => {
    for (const time of ['24:00', '08:60', '8:00', '0800', '08:00:00', '']) {
      expect(HHMM.safeParse(time).success).toBe(false);
    }
  });
});

describe('durationSchema', () => {
  it('accepts each duration kind', () => {
    expect(durationSchema.safeParse({ kind: 'days', value: 7 }).success).toBe(true);
    expect(durationSchema.safeParse({ kind: 'doses', value: 21 }).success).toBe(true);
    expect(durationSchema.safeParse({ kind: 'ongoing' }).success).toBe(true);
  });

  it('requires a value for bounded durations', () => {
    expect(durationSchema.safeParse({ kind: 'days' }).success).toBe(false);
  });

  it('rejects a non-positive or fractional day count', () => {
    expect(durationSchema.safeParse({ kind: 'days', value: 0 }).success).toBe(false);
    expect(durationSchema.safeParse({ kind: 'days', value: 1.5 }).success).toBe(false);
  });
});

describe('scheduleSchema', () => {
  it('accepts a fixed_times schedule and defaults v to 1', () => {
    const parsed = scheduleSchema.parse({
      kind: 'fixed_times',
      times: ['08:00', '20:00'],
      dose: { amount: 1, unit: 'tablet' },
      food: 'after_meal',
      duration: { kind: 'days', value: 7 },
    });

    expect(parsed.v).toBe(1);
    expect(parsed.times).toEqual(['08:00', '20:00']);
  });

  it('accepts an every_x_hours schedule', () => {
    expect(
      scheduleSchema.safeParse({ kind: 'every_x_hours', interval_hours: 8, anchor: '08:00' }).success,
    ).toBe(true);
  });

  it('accepts an as_needed schedule with no times', () => {
    expect(scheduleSchema.safeParse({ kind: 'as_needed' }).success).toBe(true);
  });

  it('rejects fixed_times without any times', () => {
    expect(scheduleSchema.safeParse({ kind: 'fixed_times' }).success).toBe(false);
    expect(scheduleSchema.safeParse({ kind: 'fixed_times', times: [] }).success).toBe(false);
  });

  it('rejects repeated times, which would double up a dose', () => {
    expect(
      scheduleSchema.safeParse({ kind: 'fixed_times', times: ['08:00', '08:00'] }).success,
    ).toBe(false);
  });

  it('rejects an unbounded times array', () => {
    const times = Array.from({ length: 13 }, (_, i) => `${String(i).padStart(2, '0')}:00`);
    expect(scheduleSchema.safeParse({ kind: 'fixed_times', times }).success).toBe(false);
  });

  it('rejects an unknown kind', () => {
    expect(scheduleSchema.safeParse({ kind: 'twice_weekly', times: ['08:00'] }).success).toBe(false);
  });

  it('strips unknown keys rather than rejecting the whole schedule', () => {
    const parsed = scheduleSchema.parse({
      kind: 'as_needed',
      confidence: 0.87,
    });

    expect(parsed).not.toHaveProperty('confidence');
  });

  it('allows food to be null or absent', () => {
    expect(scheduleSchema.safeParse({ kind: 'as_needed', food: null }).success).toBe(true);
    expect(scheduleSchema.safeParse({ kind: 'as_needed' }).success).toBe(true);
  });

  it('rejects an unrecognised food value', () => {
    expect(scheduleSchema.safeParse({ kind: 'as_needed', food: 'whenever' }).success).toBe(false);
  });
});
