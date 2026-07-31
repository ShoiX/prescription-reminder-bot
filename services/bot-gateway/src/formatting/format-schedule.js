const FOOD_TEXT = {
  before_meal: 'before meals',
  after_meal: 'after meals',
  with_food: 'with food',
};

/**
 * Renders a dose as "1 tablet", or an empty string when the prescription
 * didn't state one.
 * @param {{amount: number, unit: string}} [dose]
 * @returns {string}
 */
function formatDose(dose) {
  if (!dose) {
    return '';
  }
  const plural = dose.amount === 1 ? '' : 's';
  return `${dose.amount} ${dose.unit}${plural}`;
}

/**
 * Joins a list into "a, b and c".
 * @param {string[]} items
 * @returns {string}
 */
function joinWithAnd(items) {
  if (items.length <= 1) {
    return items.join('');
  }
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * Renders the timing half of a schedule.
 * @param {object} schedule
 * @returns {string}
 */
function formatTiming(schedule) {
  if (schedule.kind === 'fixed_times') {
    return `at ${joinWithAnd(schedule.times)}`;
  }
  if (schedule.kind === 'every_x_hours') {
    return `every ${schedule.interval_hours} hours, starting at ${schedule.anchor}`;
  }
  return 'as needed — no reminders will be sent';
}

/**
 * Renders how long the course runs.
 * @param {object} [duration]
 * @returns {string}
 */
function formatDuration(duration) {
  if (!duration || duration.kind === 'ongoing') {
    return '';
  }
  if (duration.kind === 'days') {
    return `for ${duration.value} ${duration.value === 1 ? 'day' : 'days'}`;
  }
  return `for ${duration.value} ${duration.value === 1 ? 'dose' : 'doses'}`;
}

/**
 * Renders a schedule as one plain-English line.
 *
 * This function has two jobs, and they must stay the same function. It
 * produces the text the user reads on the confirmation keyboard, *and* the
 * value stored in `medications.sig` when they approve it. The model's
 * envelope has no `sig` field of its own, and deriving it here guarantees
 * the stored instruction is exactly what the user agreed to rather than a
 * second, subtly different rendering of it.
 *
 * Times are printed exactly as stored — local wall-clock strings, never
 * converted to another zone.
 * @param {object} schedule - a schedule matching shared-schemas' scheduleSchema.
 * @returns {string} e.g. "1 tablet at 08:00 and 20:00, after meals, for 7 days".
 */
export function formatSchedule(schedule) {
  const parts = [
    [formatDose(schedule.dose), formatTiming(schedule)].filter(Boolean).join(' '),
    schedule.food ? FOOD_TEXT[schedule.food] : '',
    formatDuration(schedule.duration),
  ];

  return parts.filter(Boolean).join(', ');
}
