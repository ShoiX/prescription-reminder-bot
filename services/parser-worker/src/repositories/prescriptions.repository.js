import { createBaseRepository } from '@prescription-bot/shared-db';

/**
 * Repository for `prescriptions`, as parser-worker uses it.
 *
 * Unlike bot-gateway's copy, these transitions are **not** scoped by
 * `user_id`, and that is correct: parser-worker drives the pipeline on the
 * system's behalf, not in response to a user request, so there is no user
 * whose ownership could be checked. Sharing one repository between the two
 * services would mean exposing an unscoped lookup to bot-gateway, which is
 * exactly what the authorization rule forbids — so the two stay separate.
 * @param {{pool: import('pg').Pool}} params
 * @returns {{transitionStatus: Function, findById: Function, findStale: Function}}
 */
export function createPrescriptionsRepository({ pool }) {
  const base = createBaseRepository({ pool, table: 'prescriptions' });

  /**
   * Moves a prescription to a new status, only if it is still in the one
   * the caller expects, and merges anything given into `raw_extraction`.
   *
   * The update and the read of the owning user's Telegram id happen in one
   * statement so the claim stays atomic — every side effect downstream is
   * gated on this returning a row.
   *
   * `raw_extraction` is merged with `||` rather than replaced, so a later
   * hop's breadcrumb doesn't erase an earlier one's.
   * @param {object} params
   * @param {string} params.id
   * @param {string} params.from - the status the row must currently hold.
   * @param {string} params.to
   * @param {object} [params.merge] - merged into `raw_extraction` when given.
   * @returns {Promise<object|null>} the updated row plus `telegram_id`, or
   *   null if another delivery already moved it on.
   */
  const transitionStatus = async ({ id, from, to, merge }) => {
    const result = await base.query(
      `WITH updated AS (
         UPDATE prescriptions
            SET status = $2,
                raw_extraction = CASE
                  WHEN $4::jsonb IS NULL THEN raw_extraction
                  ELSE COALESCE(raw_extraction, '{}'::jsonb) || $4::jsonb
                END
          WHERE id = $1 AND status = $3
          RETURNING id, user_id, image_key, status, raw_extraction
       )
       SELECT updated.*, users.telegram_id
         FROM updated
         JOIN users ON users.id = updated.user_id`,
      [id, to, from, merge === undefined ? null : JSON.stringify(merge)],
    );

    return result.rows[0] ?? null;
  };

  /**
   * Reads a prescription and its owner's Telegram id.
   *
   * Used only after a transition returned no rows, to work out whether the
   * work was already done (in which case the event is simply re-published)
   * or the row had moved somewhere unexpected.
   * @param {{id: string}} params
   * @returns {Promise<object|null>}
   */
  const findById = async ({ id }) => {
    const result = await base.query(
      `SELECT p.id, p.user_id, p.image_key, p.status, p.raw_extraction, u.telegram_id
         FROM prescriptions p
         JOIN users u ON u.id = p.user_id
        WHERE p.id = $1`,
      [id],
    );
    return result.rows[0] ?? null;
  };

  /**
   * Finds prescriptions whose inference has been outstanding too long.
   *
   * Nothing else would ever notice these. The pipeline advances only when
   * a notification arrives, so a notification that never does — a purged
   * queue, an expired message — would otherwise leave the row waiting
   * forever and the user with no answer.
   * @param {object} params
   * @param {string[]} params.statuses - the in-flight statuses to sweep.
   * @param {number} params.olderThanMs - age past which a row is stale.
   * @param {number} [params.limit] - cap per sweep.
   * @returns {Promise<object[]>} the stale rows, with `telegram_id`.
   */
  const findStale = async ({ statuses, olderThanMs, limit = 100 }) => {
    const result = await base.query(
      `SELECT p.id, p.user_id, p.status, u.telegram_id
         FROM prescriptions p
         JOIN users u ON u.id = p.user_id
        WHERE p.status = ANY($1)
          AND p.created_at < now() - make_interval(secs => $2)
        ORDER BY p.created_at
        LIMIT $3`,
      [statuses, olderThanMs / 1000, limit],
    );
    return result.rows;
  };

  return { transitionStatus, findById, findStale };
}
