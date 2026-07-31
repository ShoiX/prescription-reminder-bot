/**
 * The timezone every new user row is created with.
 *
 * Hardcoded for now. Telegram's API gives no timezone for a user, and
 * `users.timezone` is NOT NULL, so something has to be written at signup.
 * This only becomes load-bearing once the scheduler resolves schedule
 * wall-clock times to UTC instants — until then it affects only the
 * `starts_on` date computed at confirmation time.
 *
 * When per-user timezones are needed, this constant is the single place to
 * revisit: add a `/timezone` command that validates an IANA name and
 * updates the row, and stop defaulting silently.
 * @type {string}
 */
export const DEFAULT_TIMEZONE = 'Asia/Manila';
