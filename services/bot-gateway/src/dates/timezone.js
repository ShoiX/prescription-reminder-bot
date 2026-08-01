/**
 * The system's one timezone.
 *
 * Read from the environment rather than hardcoded, because the scheduler
 * reads the same variable when it converts schedule wall-clock times into
 * UTC instants. Two independent constants would eventually disagree, and
 * the symptom would be reminders firing at the wrong hour rather than
 * anything that looks like a configuration error.
 *
 * Telegram's API gives no timezone for a user and `users.timezone` is NOT
 * NULL, so this is what gets written at signup. Nothing reads that column
 * yet — it exists as the seam for per-user timezones, which would mean
 * passing it into the scheduler's query instead of this value.
 * @type {string}
 */
export const DEFAULT_TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Manila';
