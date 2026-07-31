import { createBaseRepository } from '@prescription-bot/shared-db';

/**
 * Repository for the `users` table.
 * @param {{pool: import('pg').Pool}} params
 * @returns {{ensure: Function, findById: Function, deleteById: Function}}
 */
export function createUsersRepository({ pool }) {
  const base = createBaseRepository({ pool, table: 'users' });

  /**
   * Returns the user for a Telegram id, creating the row on first contact.
   *
   * The `DO UPDATE` is a deliberate no-op assignment: it exists only so the
   * statement still has a row to `RETURNING` when the user already exists.
   * A plain `DO NOTHING` returns nothing on conflict, which would need a
   * second round trip; assigning `timezone` instead would silently reset a
   * timezone the user had chosen.
   * @param {object} params
   * @param {string} params.telegramId - the user's Telegram id, as a string.
   * @param {string} params.timezone - timezone for a newly created row only.
   * @returns {Promise<{id: string, telegram_id: string, timezone: string}>}
   */
  const ensure = async ({ telegramId, timezone }) => {
    const result = await base.query(
      `INSERT INTO users (telegram_id, timezone)
       VALUES ($1, $2)
       ON CONFLICT (telegram_id) DO UPDATE SET telegram_id = EXCLUDED.telegram_id
       RETURNING id, telegram_id, timezone`,
      [telegramId, timezone],
    );
    return result.rows[0];
  };

  /**
   * Reads a user by their own id.
   *
   * This is not an exception to the "never a bare findById" rule — that
   * rule is about rows *owned by* a user, where an id alone doesn't
   * establish who may see it. Here the id **is** the user identity, so
   * there is no second party to scope against. Callers must still only
   * pass an id they resolved from the authenticated Telegram id.
   * @param {{id: string, client?: import('pg').PoolClient|null}} params
   * @returns {Promise<{id: string, timezone: string}|null>}
   */
  const findById = async ({ id, client = null }) => {
    const result = await base.query(
      'SELECT id, telegram_id, timezone FROM users WHERE id = $1',
      [id],
      client,
    );
    return result.rows[0] ?? null;
  };

  /**
   * Deletes a user row. Only valid once every row referencing it is gone.
   * @param {{id: string, client?: import('pg').PoolClient|null}} params
   * @returns {Promise<number>} rows deleted.
   */
  const deleteById = async ({ id, client = null }) => {
    const result = await base.query('DELETE FROM users WHERE id = $1', [id], client);
    return result.rowCount;
  };

  return { ensure, findById, deleteById };
}
