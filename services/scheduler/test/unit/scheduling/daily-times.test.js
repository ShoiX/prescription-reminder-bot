import { describe, expect, it } from 'vitest';
import { dailyTimesFor } from '../../../src/scheduling/daily-times.js';

const withDuration = (schedule) => ({ duration: { kind: 'ongoing' }, ...schedule });

describe('dailyTimesFor — never reminds', () => {
  it('returns null for as_needed, even with a duration', () => {
    expect(dailyTimesFor(withDuration({ kind: 'as_needed' }))).toBeNull();
  });

  it('returns null when the model read no duration', () => {
    // Absent duration is "unknown", not "ongoing" — the distinction decides
    // whether the user is reminded at all.
    expect(dailyTimesFor({ kind: 'fixed_times', times: ['08:00'] })).toBeNull();
    expect(dailyTimesFor({ kind: 'every_x_hours', interval_hours: 8, anchor: '08:00' })).toBeNull();
  });

  it('reminds when duration is explicitly ongoing', () => {
    expect(dailyTimesFor(withDuration({ kind: 'fixed_times', times: ['08:00'] }))).toEqual(['08:00']);
  });
});

describe('dailyTimesFor — fixed_times', () => {
  it('returns the times sorted', () => {
    expect(dailyTimesFor(withDuration({ kind: 'fixed_times', times: ['20:00', '08:00'] }))).toEqual([
      '08:00',
      '20:00',
    ]);
  });

  it('does not mutate the stored schedule', () => {
    const schedule = withDuration({ kind: 'fixed_times', times: ['20:00', '08:00'] });
    dailyTimesFor(schedule);
    expect(schedule.times).toEqual(['20:00', '08:00']);
  });
});

describe('dailyTimesFor — every_x_hours', () => {
  const everyXHours = (interval_hours, anchor) =>
    dailyTimesFor(withDuration({ kind: 'every_x_hours', interval_hours, anchor }));

  it('divides the day evenly when the interval divides 24', () => {
    expect(everyXHours(8, '08:00')).toEqual(['00:00', '08:00', '16:00']);
    expect(everyXHours(6, '08:00')).toEqual(['02:00', '08:00', '14:00', '20:00']);
    expect(everyXHours(12, '08:00')).toEqual(['08:00', '20:00']);
  });

  it('floors rather than ceils, so no two doses are closer than the interval', () => {
    // ceil() would add 04:00 here — four hours after 23:00, not five.
    expect(everyXHours(5, '08:00')).toEqual(['08:00', '13:00', '18:00', '23:00']);
    // ceil() would add 06:00 — two hours before the 08:00 anchor.
    expect(everyXHours(11, '08:00')).toEqual(['08:00', '19:00']);
  });

  it('falls back to once daily at the anchor for intervals over 12 hours', () => {
    expect(everyXHours(13, '08:00')).toEqual(['08:00']);
    expect(everyXHours(24, '08:00')).toEqual(['08:00']);
  });

  it('produces 24 times for hourly dosing', () => {
    expect(everyXHours(1, '08:00')).toHaveLength(24);
  });

  it('keeps non-midnight anchors', () => {
    expect(everyXHours(8, '02:00')).toEqual(['02:00', '10:00', '18:00']);
    expect(everyXHours(12, '07:30')).toEqual(['07:30', '19:30']);
  });

  it('never spaces two doses closer than the interval, for any interval or anchor', () => {
    for (let interval = 1; interval <= 24; interval += 1) {
      for (const anchor of ['00:00', '07:30', '08:00', '13:45', '23:59']) {
        const times = everyXHours(interval, anchor);
        const minutes = times.map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));

        expect(new Set(times).size, `${interval}h @ ${anchor} has duplicates`).toBe(times.length);
        expect(times, `${interval}h @ ${anchor} lost its anchor`).toContain(anchor);

        // Circular gaps: consecutive differences plus the overnight wrap.
        for (let i = 0; i < minutes.length; i += 1) {
          const next = minutes[(i + 1) % minutes.length];
          const gap = (next - minutes[i] + 1440) % 1440 || 1440;
          expect(gap, `${interval}h @ ${anchor} has a ${gap}min gap`).toBeGreaterThanOrEqual(
            interval * 60,
          );
        }
      }
    }
  });
});
