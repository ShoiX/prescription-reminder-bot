import { createBaseRepository } from '@prescription-bot/shared-db';

const COLUMNS_PER_ROW = 7;

/**
 * Repository for the `medications` table.
 * @param {{pool: import('pg').Pool}} params
 * @returns {{createMany: Function, deleteAllForUser: Function}}
 */
export function createMedicationsRepository({ pool }) {
  const base = createBaseRepository({ pool, table: 'medications' });

  /**
   * Inserts the medications a user just confirmed, in one statement.
   *
   * The placeholder list is generated, but only ever as `$n` positions —
   * every value, including the schedule JSON, travels as a bound
   * parameter. Model output must never reach a query as text.
   *
   * `schedule` is stringified and cast to `jsonb` explicitly rather than
   * relying on the driver's implicit object serialization, so what lands
   * in the column is exactly the object that was validated.
   * @param {object} params
   * @param {import('pg').PoolClient} params.client - confirmation writes
   *   run in a transaction alongside the prescription's status change.
   * @param {string} params.userId
   * @param {string} params.prescriptionId
   * @param {Array<{medicine: string, sig: string, schedule: object, startsOn: string, endsOn: string|null}>} params.rows
   * @returns {Promise<{count: number}>} how many rows were written.
   */
  const createMany = async ({ client, userId, prescriptionId, rows }) => {
    if (rows.length === 0) {
      return { count: 0 };
    }

    const values = [];
    const tuples = rows.map((row, index) => {
      values.push(userId, prescriptionId, row.medicine, row.sig, JSON.stringify(row.schedule), row.startsOn, row.endsOn);
      const at = index * COLUMNS_PER_ROW;
      return `($${at + 1}, $${at + 2}, $${at + 3}, $${at + 4}, $${at + 5}::jsonb, $${at + 6}, $${at + 7})`;
    });

    const result = await base.query(
      `INSERT INTO medications (user_id, prescription_id, medicine, sig, schedule, starts_on, ends_on)
       VALUES ${tuples.join(', ')}
       RETURNING id`,
      values,
      client,
    );

    return { count: result.rowCount };
  };

  /**
   * Deletes every medication belonging to a user.
   * @param {{userId: string, client?: import('pg').PoolClient|null}} params
   * @returns {Promise<number>} rows deleted.
   */
  const deleteAllForUser = async ({ userId, client = null }) => {
    const result = await base.query('DELETE FROM medications WHERE user_id = $1', [userId], client);
    return result.rowCount;
  };

  return { createMany, deleteAllForUser };
}
