import { createBaseRepository } from '@prescription-bot/shared-db';

/**
 * Reads what a reminder message needs to say.
 *
 * `doses` carries no `user_id` of its own — it is reachable only through
 * `medications` — so the user scope joins through that table rather than
 * trusting the ids on the event. The event says which dose to remind about;
 * it is not evidence that the dose belongs to the user it names, and this
 * query is where that gets checked.
 * @param {{pool: import('pg').Pool}} params
 * @returns {{findForUser: Function}}
 */
export function createRemindersRepository({ pool }) {
  const base = createBaseRepository({ pool, table: 'doses' });

  /**
   * The medicine and instructions for one of a user's doses.
   *
   * Returns null when the dose isn't theirs, doesn't exist, or its
   * medication has since been stopped — a reminder that lost its race with
   * the stop button should not be sent.
   * @param {{doseId: string, userId: string}} params
   * @returns {Promise<{medication_id: string, medicine: string, sig: string}|null>}
   */
  const findForUser = async ({ doseId, userId }) => {
    const result = await base.query(
      `SELECT m.id AS medication_id, m.medicine, m.sig
         FROM doses d
         JOIN medications m ON m.id = d.medication_id
        WHERE d.id = $1 AND m.user_id = $2 AND m.active`,
      [doseId, userId],
    );
    return result.rows[0] ?? null;
  };

  return { findForUser };
}
