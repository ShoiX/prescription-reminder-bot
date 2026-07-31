import { createBaseRepository } from '@prescription-bot/shared-db';

/**
 * Repository for the `doses` table.
 *
 * `doses` carries no `user_id` of its own — it is reachable only through
 * `medications` — so every user-scoped statement here joins through that
 * table rather than trusting a medication id on its own.
 * @param {{pool: import('pg').Pool}} params
 * @returns {{deleteAllForUser: Function}}
 */
export function createDosesRepository({ pool }) {
  const base = createBaseRepository({ pool, table: 'doses' });

  /**
   * Deletes every dose belonging to a user's medications. Must run before
   * the medications themselves, to satisfy the foreign key.
   * @param {{userId: string, client?: import('pg').PoolClient|null}} params
   * @returns {Promise<number>} rows deleted.
   */
  const deleteAllForUser = async ({ userId, client = null }) => {
    const result = await base.query(
      `DELETE FROM doses
        WHERE medication_id IN (SELECT id FROM medications WHERE user_id = $1)`,
      [userId],
      client,
    );
    return result.rowCount;
  };

  return { deleteAllForUser };
}
