import { describe, expect, it } from 'vitest';
import { addDays, todayInTimezone } from '../../../src/dates/local-date.js';

describe('todayInTimezone', () => {
  it('returns an ISO calendar date', () => {
    const at = new Date('2026-07-30T04:00:00.000Z');
    expect(todayInTimezone('Asia/Manila', at)).toBe('2026-07-30');
  });

  it('uses the user’s calendar day, not the server’s UTC day', () => {
    // 20:30 UTC is already the next morning in Manila (UTC+8). Taking the
    // server's date here would start a course of treatment a day early.
    const at = new Date('2026-07-30T20:30:00.000Z');

    expect(todayInTimezone('UTC', at)).toBe('2026-07-30');
    expect(todayInTimezone('Asia/Manila', at)).toBe('2026-07-31');
  });

  it('handles a timezone behind UTC', () => {
    const at = new Date('2026-07-30T02:00:00.000Z');
    expect(todayInTimezone('America/New_York', at)).toBe('2026-07-29');
  });
});

describe('addDays', () => {
  it('adds whole calendar days', () => {
    expect(addDays('2026-07-30', 6)).toBe('2026-08-05');
  });

  it('crosses a year boundary', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
  });

  it('handles a leap day', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('does not drift across a DST transition, because it is pure date arithmetic', () => {
    // US DST starts 2026-03-08; a 7-day course from the 6th still ends on
    // the 12th regardless of the 23-hour day in between.
    expect(addDays('2026-03-06', 6)).toBe('2026-03-12');
  });

  it('adds nothing for zero', () => {
    expect(addDays('2026-07-30', 0)).toBe('2026-07-30');
  });
});
