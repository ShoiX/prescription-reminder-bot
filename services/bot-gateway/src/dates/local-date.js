/**
 * The calendar date it currently is for someone in `timezone`.
 *
 * Used to set `medications.starts_on`, which is a `DATE` — a calendar day,
 * not an instant. Deriving it from the user's timezone rather than from
 * `CURRENT_DATE` matters: the database server's clock is UTC, so a user
 * confirming a prescription at 8am in Manila would otherwise get a
 * `starts_on` of the previous day.
 * @param {string} timezone - IANA timezone name, e.g. 'Asia/Manila'.
 * @param {Date} [now] - the instant to resolve; injectable for tests.
 * @returns {string} the local date as 'YYYY-MM-DD'.
 */
export function todayInTimezone(timezone, now = new Date()) {
  // 'en-CA' formats as YYYY-MM-DD, which is exactly the ISO date shape
  // Postgres wants for a DATE column.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Adds a whole number of days to a calendar date.
 *
 * Pure date-string arithmetic with no timezone involved — a course of
 * treatment is counted in calendar days, so this must not drift across a
 * DST boundary the way adding milliseconds to an instant would.
 * @param {string} isoDate - a date as 'YYYY-MM-DD'.
 * @param {number} days - days to add; may be negative.
 * @returns {string} the resulting date as 'YYYY-MM-DD'.
 */
export function addDays(isoDate, days) {
  const [year, month, day] = isoDate.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day));
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}
