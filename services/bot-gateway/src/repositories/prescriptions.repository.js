import { createBaseRepository } from '@prescription-bot/shared-db';
import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';

const RETURNED_COLUMNS = ['id', 'user_id', 'image_key', 'status', 'raw_extraction'];

/**
 * Repository for the `prescriptions` table, as bot-gateway uses it.
 *
 * Every read and every transition here is scoped by `user_id`, because
 * bot-gateway only ever acts on a specific user's behalf. parser-worker
 * has its own copy of this repository whose transitions are unscoped —
 * it drives the pipeline, not a user request. Sharing one repository
 * between them would mean exposing an unscoped lookup here, which is
 * exactly what the authorization rule forbids.
 * @param {{pool: import('pg').Pool}} params
 * @returns {{create: Function, findForUser: Function, transitionStatus: Function, deleteAllForUser: Function}}
 */
export function createPrescriptionsRepository({ pool }) {
  const base = createBaseRepository({ pool, table: 'prescriptions' });

  /**
   * Records a newly uploaded prescription image.
   * @param {{userId: string, imageKey: string, client?: import('pg').PoolClient|null}} params
   * @returns {Promise<{id: string}>} the new row's id.
   */
  const create = async ({ userId, imageKey, client = null }) => {
    const result = await base.query(
      'INSERT INTO prescriptions (user_id, image_key, status) VALUES ($1, $2, $3) RETURNING id',
      [userId, imageKey, PRESCRIPTION_STATUS.UPLOADED],
      client,
    );
    return result.rows[0];
  };

  /**
   * Reads one of this user's prescriptions.
   * @param {{id: string, userId: string, client?: import('pg').PoolClient|null}} params
   * @returns {Promise<object|null>} the row, or null if it isn't theirs.
   */
  const findForUser = ({ id, userId, client = null }) =>
    base.findByIdForUser({ id, userId, columns: RETURNED_COLUMNS, client });

  /**
   * Moves a prescription from one status to another, only if it is still
   * in the status the caller expects.
   *
   * Returning `null` is the normal, expected outcome for a redelivered
   * message or a double-tapped button — the caller should treat it as
   * "someone already did this" and stop, not as an error.
   * @param {object} params
   * @param {string} params.id
   * @param {string} params.userId - always required here; bot-gateway acts
   *   only on behalf of a user, so the transition doubles as the
   *   authorization check.
   * @param {string} params.from - the status the row must currently hold.
   * @param {string} params.to - the status to move it to.
   * @param {object} [params.rawExtraction] - replaces `raw_extraction` when given.
   * @param {import('pg').PoolClient|null} [params.client]
   * @returns {Promise<object|null>} the updated row, or null if it had moved on.
   */
  const transitionStatus = ({ id, userId, from, to, rawExtraction, client = null }) => {
    const set = { status: to };
    if (rawExtraction !== undefined) {
      set.raw_extraction = JSON.stringify(rawExtraction);
    }

    return base.conditionalUpdate({
      id,
      userId,
      where: { status: from },
      set,
      returning: RETURNED_COLUMNS,
      client,
    });
  };

  /**
   * Deletes every prescription belonging to a user.
   * @param {{userId: string, client?: import('pg').PoolClient|null}} params
   * @returns {Promise<number>} rows deleted.
   */
  const deleteAllForUser = async ({ userId, client = null }) => {
    const result = await base.query('DELETE FROM prescriptions WHERE user_id = $1', [userId], client);
    return result.rowCount;
  };

  return { create, findForUser, transitionStatus, deleteAllForUser };
}
