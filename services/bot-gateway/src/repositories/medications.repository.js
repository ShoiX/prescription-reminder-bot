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
   * Stops reminders for one of a user's medications.
   *
   * `AND user_id = $2` is the authorization check — the medication id
   * arrives in callback data and proves nothing about ownership — and
   * `AND active` makes a second tap a no-op. One statement doing both, as
   * everywhere else in this codebase.
   *
   * Only *future pending* doses are deleted. Doses already sent are the
   * user's history, and a dose whose time has arrived may already be in
   * flight to the notifier — deleting it would leave a reminder naming a
   * row that no longer exists. Restricting to `scheduled_at > now()` also
   * makes this disjoint from the scheduler's claim query, which only ever
   * touches `scheduled_at <= now()`, so the two can never race.
   * @param {object} params
   * @param {string} params.medicationId
   * @param {string} params.userId
   * @param {import('pg').PoolClient} params.client - both statements must
   *   commit together, or a crash between them leaves doses queued for a
   *   medication nothing will ever materialize again.
   * @returns {Promise<{medicine: string}|null>} null if it isn't theirs or
   *   was already stopped.
   */
  const stop = async ({ medicationId, userId, client }) => {
    const stopped = await base.conditionalUpdate({
      id: medicationId,
      userId,
      where: { active: true },
      set: { active: false },
      returning: ['id', 'medicine'],
      client,
    });

    if (!stopped) {
      return null;
    }

    await base.query(
      `DELETE FROM doses
        WHERE medication_id = $1 AND status = 'pending' AND scheduled_at > now()`,
      [medicationId],
      client,
    );

    return stopped;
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

  return { createMany, stop, deleteAllForUser };
}
