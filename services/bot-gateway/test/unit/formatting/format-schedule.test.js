import { describe, expect, it } from 'vitest';
import { formatSchedule } from '../../../src/formatting/format-schedule.js';

describe('formatSchedule', () => {
  it('renders a fixed-times schedule with dose, food, and duration', () => {
    expect(
      formatSchedule({
        kind: 'fixed_times',
        times: ['08:00', '20:00'],
        dose: { amount: 1, unit: 'tablet' },
        food: 'after_meal',
        duration: { kind: 'days', value: 7 },
      }),
    ).toBe('1 tablet at 08:00 and 20:00, after meals, for 7 days');
  });

  it('lists three or more times readably', () => {
    expect(formatSchedule({ kind: 'fixed_times', times: ['08:00', '14:00', '20:00'] })).toBe(
      'at 08:00, 14:00 and 20:00',
    );
  });

  it('prints times exactly as stored, without converting them', () => {
    const rendered = formatSchedule({ kind: 'fixed_times', times: ['23:30'] });
    expect(rendered).toContain('23:30');
  });

  it('renders an interval schedule with its anchor', () => {
    expect(
      formatSchedule({
        kind: 'every_x_hours',
        interval_hours: 8,
        anchor: '08:00',
        dose: { amount: 2, unit: 'capsule' },
      }),
    ).toBe('2 capsules every 8 hours, starting at 08:00');
  });

  it('says plainly that an as-needed medication produces no reminders', () => {
    expect(formatSchedule({ kind: 'as_needed', dose: { amount: 1, unit: 'tablet' } })).toBe(
      '1 tablet as needed — no reminders will be sent',
    );
  });

  it('omits a dose the prescription did not state', () => {
    expect(formatSchedule({ kind: 'fixed_times', times: ['08:00'] })).toBe('at 08:00');
  });

  it('omits an ongoing duration rather than saying "for ongoing"', () => {
    expect(
      formatSchedule({ kind: 'fixed_times', times: ['08:00'], duration: { kind: 'ongoing' } }),
    ).toBe('at 08:00');
  });

  it('renders a dose-count duration', () => {
    expect(
      formatSchedule({ kind: 'fixed_times', times: ['08:00'], duration: { kind: 'doses', value: 21 } }),
    ).toBe('at 08:00, for 21 doses');
  });

  it('uses singular units where appropriate', () => {
    expect(
      formatSchedule({
        kind: 'fixed_times',
        times: ['08:00'],
        dose: { amount: 1, unit: 'tablet' },
        duration: { kind: 'days', value: 1 },
      }),
    ).toBe('1 tablet at 08:00, for 1 day');
  });

  it('handles a null food value', () => {
    expect(formatSchedule({ kind: 'fixed_times', times: ['08:00'], food: null })).toBe('at 08:00');
  });
});
