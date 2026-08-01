const MINUTES_PER_DAY = 24 * 60;

/**
 * Parses 'HH:MM' into minutes since local midnight.
 * @param {string} time
 * @returns {number}
 */
const toMinutes = (time) => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

/**
 * Renders minutes since local midnight back as 'HH:MM'.
 * @param {number} minutes
 * @returns {string}
 */
const toClock = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * The local wall-clock times a schedule fires at on any single day, or null
 * if it never produces reminders.
 *
 * This is the only scheduling logic that lives in JavaScript. It is pure —
 * no dates, no timezone, no clock — because *which times of day* is a
 * property of the schedule alone. Which calendar days those times fall on,
 * and which UTC instants they correspond to, is left to SQL, where Postgres
 * does the timezone conversion.
 *
 * Two cases produce no reminders at all:
 *   - `as_needed` — PRN medications are logged, not nagged.
 *   - `duration` absent — the model read no course length. Unknown is not
 *     the same as open-ended (`{kind:'ongoing'}`, which *does* remind), and
 *     inventing a schedule to nag about would be guessing.
 * @param {object} schedule - a validated `medications.schedule`.
 * @returns {string[]|null} sorted unique 'HH:MM', or null.
 */
export function dailyTimesFor(schedule) {
  if (schedule.kind === 'as_needed' || schedule.duration == null) {
    return null;
  }

  if (schedule.kind === 'fixed_times') {
    return [...schedule.times].sort();
  }

  // `every_x_hours` is anchored per local day: the sequence restarts from
  // `anchor` every day rather than chaining continuously from the first
  // dose. Chaining drifts off the anchor for any interval that doesn't
  // divide 24 — a q5h medication anchored at 08:00 would be firing at
  // 03:00 by day three, and the prescriber's anchor stops meaning anything.
  //
  // floor(), not ceil(): ceil adds a dose that wraps past midnight and
  // lands too close to the anchor. q11h would give 06:00, 08:00, 19:00 — a
  // two-hour gap between the first two. floor() guarantees no two doses are
  // ever closer together than `interval_hours`; the cost is a longer
  // overnight gap, and erring long is safe where erring short is an
  // overdose.
  const anchor = toMinutes(schedule.anchor);
  const step = schedule.interval_hours * 60;
  const perDay = Math.max(1, Math.floor(24 / schedule.interval_hours));

  const times = new Set();
  for (let k = 0; k < perDay; k += 1) {
    times.add(toClock((anchor + k * step) % MINUTES_PER_DAY));
  }

  return [...times].sort();
}
