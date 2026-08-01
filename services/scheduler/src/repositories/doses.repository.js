import { createBaseRepository } from '@prescription-bot/shared-db';
import { DOSE_STATUS } from '@prescription-bot/shared-schemas';

/**
 * Repository for the scheduler's two jobs: materializing future doses and
 * claiming due ones.
 *
 * Everything calendar- or timezone-shaped happens here in SQL rather than
 * in JavaScript. Postgres has full tzdata and `AT TIME ZONE`, it raises on
 * an impossible date where `new Date()` silently rolls over to the next
 * month, and keeping it here means the scheduler never builds a `Date` from
 * stored data — which also sidesteps `pg` parsing `DATE` columns at the
 * *server's* local midnight, an off-by-one that shifts with container
 * timezone.
 * @param {{pool: import('pg').Pool}} params
 * @returns {{findActive: Function, materialize: Function, claimDue: Function}}
 */
export function createDosesRepository({ pool }) {
  const base = createBaseRepository({ pool, table: 'doses' });

  /**
   * Active medications that could produce doses, oldest id first.
   *
   * Paged rather than loaded whole: the tick holds each medication's row
   * only long enough to materialize it, so a large table doesn't turn into
   * a large heap allocation.
   * @param {{afterId?: string, limit?: number}} params
   * @returns {Promise<Array<{id: string, schedule: object}>>}
   */
  const findActive = async ({ afterId = '0', limit = 200 } = {}) => {
    const result = await base.query(
      `SELECT id, schedule
         FROM medications
        WHERE active AND id > $1
        ORDER BY id
        LIMIT $2`,
      [afterId, limit],
    );
    return result.rows;
  };

  /**
   * Creates any missing doses for one medication inside the horizon.
   *
   * Recomputes the whole window every tick rather than tracking a cursor.
   * The schema is locked, so there is nowhere to store a cursor — and
   * `UNIQUE (medication_id, scheduled_at)` already is one. With a 15-minute
   * tick and a 7-day horizon nearly every candidate already exists, so
   * `ON CONFLICT DO NOTHING` is load-bearing on the ordinary path, not a
   * rare-failure safety net. That is exactly why it must not be replaced
   * with a read-then-write check: two overlapping ticks would both see a
   * dose as missing and both insert it.
   * @param {object} params
   * @param {string} params.medicationId
   * @param {string} params.timezone - IANA name; the system's one timezone.
   * @param {number} params.horizonDays
   * @param {string[]} params.times - `dailyTimesFor()` output.
   * @param {number|null} params.doseCap - total doses allowed, or null.
   * @param {number} params.graceMs - how late a dose may be and still count.
   * @returns {Promise<number>} how many doses were created.
   */
  const materialize = async ({ medicationId, timezone, horizonDays, times, doseCap, graceMs }) => {
    const result = await base.query(
      `WITH med AS (
         SELECT id, starts_on, ends_on, created_at
           FROM medications
          WHERE id = $1 AND active
       ),
       taken AS (
         SELECT count(*)::int AS n FROM doses WHERE medication_id = $1
       ),
       days AS (
         -- ::date is load-bearing. generate_series(date, date, interval)
         -- returns TIMESTAMPTZ, and AT TIME ZONE on a timestamptz converts
         -- *from* UTC rather than interpreting the value *as* local — an
         -- 08:00 dose would land at 16:00Z instead of 00:00Z, firing every
         -- reminder eight hours late with nothing to flag it.
         SELECT generate_series(
                  GREATEST(med.starts_on, (now() AT TIME ZONE $2)::date),
                  LEAST(COALESCE(med.ends_on, 'infinity'::date),
                        (now() AT TIME ZONE $2)::date + $3::int),
                  interval '1 day')::date AS d
           FROM med
       ),
       candidate AS (
         SELECT (days.d + t::time) AT TIME ZONE $2 AS scheduled_at
           FROM days, unnest($4::text[]) AS t
       ),
       fresh AS (
         SELECT c.scheduled_at
           FROM candidate c, med
          WHERE c.scheduled_at >= GREATEST(
                  med.created_at,
                  now() - make_interval(secs => $5::float8 / 1000))
            -- The NOT EXISTS must sit ABOVE the LIMIT. Limiting first would
            -- re-propose doses that already exist, ON CONFLICT would drop
            -- them, and a capped course would silently truncate to one new
            -- dose per tick and eventually none.
            AND NOT EXISTS (
                  SELECT 1 FROM doses d
                   WHERE d.medication_id = $1 AND d.scheduled_at = c.scheduled_at)
          ORDER BY c.scheduled_at
          LIMIT (SELECT CASE WHEN $6::int IS NULL THEN NULL
                             ELSE GREATEST($6::int - (SELECT n FROM taken), 0) END)
       )
       INSERT INTO doses (medication_id, scheduled_at)
       SELECT $1, scheduled_at FROM fresh
       ON CONFLICT (medication_id, scheduled_at) DO NOTHING
       RETURNING id`,
      [medicationId, timezone, horizonDays, times, graceMs, doseCap],
    );
    return result.rowCount;
  };

  /**
   * Claims every dose that is due now and still worth sending.
   *
   * One statement: the claim and the context read happen together, so two
   * schedulers can never both take the same dose. `FOR UPDATE SKIP LOCKED`
   * lets a second replica move past rows the first is already claiming
   * rather than blocking behind them.
   *
   * Marking `sent` *before* the reminder is published is deliberate. A
   * crash between the two costs a missed reminder rather than a duplicate,
   * which is the safe direction for a medication prompt — and it removes
   * the need for an intermediate `claimed` state.
   *
   * A dose older than the grace window simply stops matching and stays
   * `pending`, which is already an accurate record: scheduled, never sent.
   * Firing a backlog after an outage would hand the user a burst of
   * reminders whose doses are meant to be spaced hours apart.
   * @param {{graceMs: number, limit?: number}} params
   * @returns {Promise<Array<object>>} claimed doses with their context.
   */
  const claimDue = async ({ graceMs, limit = 500 }) => {
    const result = await base.query(
      `UPDATE doses d
          SET status = $1, sent_at = now()
         FROM medications m, users u
        WHERE d.id IN (
                SELECT id FROM doses
                 WHERE status = $2
                   AND scheduled_at <= now()
                   AND scheduled_at > now() - make_interval(secs => $3::float8 / 1000)
                 ORDER BY scheduled_at
                 FOR UPDATE SKIP LOCKED
                 LIMIT $4)
          AND d.status = $2
          AND m.id = d.medication_id
          AND u.id = m.user_id
      RETURNING d.id AS dose_id,
                m.id AS medication_id,
                m.prescription_id,
                m.user_id,
                u.telegram_id`,
      [DOSE_STATUS.SENT, DOSE_STATUS.PENDING, graceMs, limit],
    );
    return result.rows;
  };

  return { findActive, materialize, claimDue };
}
