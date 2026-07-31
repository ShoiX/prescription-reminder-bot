const IDENTIFIER_PATTERN = /^[a-z_][a-z0-9_]*$/;

/**
 * Asserts a string is a plain SQL identifier before it is interpolated.
 *
 * SQL identifiers (table and column names) cannot be passed as bind
 * parameters, so the few that this module builds into statements are
 * checked against a strict pattern first. Every *value* is always a bound
 * parameter — nothing user- or model-supplied ever reaches this function.
 * @param {string} identifier - a table or column name.
 * @returns {string} the identifier, unchanged, when it is safe.
 * @throws {Error} if it is not a plain lowercase identifier.
 */
function assertIdentifier(identifier) {
  if (typeof identifier !== 'string' || !IDENTIFIER_PATTERN.test(identifier)) {
    throw new Error(`unsafe SQL identifier: ${String(identifier)}`);
  }
  return identifier;
}

/**
 * Renders a column list for a SELECT or RETURNING clause.
 * @param {string|string[]} columns - '*' or an array of column names.
 * @returns {string} the rendered list.
 */
function renderColumns(columns) {
  if (columns === '*') {
    return '*';
  }
  return columns.map(assertIdentifier).join(', ');
}

/**
 * Builds the shared query helpers every concrete repository is made of.
 *
 * The project's hard authorization rule (CLAUDE.md "Security
 * requirements") is enforced structurally here: there is deliberately **no
 * `findById`** on this helper. Not a discouraged method — an absent one.
 * Every lookup of a user-owned row goes through `findByIdForUser`, which
 * cannot be called without a `userId`, so an unscoped read of someone
 * else's prescription is not something a caller can express by accident.
 * @param {object} params
 * @param {import('pg').Pool} params.pool - the service's pool.
 * @param {string} params.table - the table this repository owns.
 * @returns {{query: Function, findByIdForUser: Function, conditionalUpdate: Function}}
 */
export function createBaseRepository({ pool, table }) {
  const tableName = assertIdentifier(table);

  /**
   * Runs a statement on the pool, or on a caller-supplied transaction client.
   * @param {string} text - parameterized SQL.
   * @param {unknown[]} [params] - bound values.
   * @param {import('pg').PoolClient|null} [client] - transaction client, if any.
   * @returns {Promise<import('pg').QueryResult>} the driver's result.
   */
  const query = (text, params = [], client = null) => (client ?? pool).query(text, params);

  /**
   * Reads one row belonging to a specific user.
   *
   * The `AND user_id = $2` is the whole point: callback data and event
   * payloads name a row id, but never establish who owns it, so ownership
   * is re-checked server-side on every read.
   * @param {object} params
   * @param {string} params.id - the row id, as a string.
   * @param {string} params.userId - the owning user's id.
   * @param {string|string[]} [params.columns] - columns to select.
   * @param {import('pg').PoolClient|null} [params.client] - transaction client.
   * @returns {Promise<object|null>} the row, or null if it doesn't exist or
   *   isn't this user's.
   */
  const findByIdForUser = async ({ id, userId, columns = '*', client = null }) => {
    const text = `SELECT ${renderColumns(columns)} FROM ${tableName} WHERE id = $1 AND user_id = $2`;
    const result = await query(text, [id, userId], client);
    return result.rows[0] ?? null;
  };

  /**
   * Updates a row only if it still matches the expected state, returning
   * the updated row or null when nothing matched.
   *
   * This is the primitive the entire idempotency design rests on. Message
   * delivery is at-least-once on both RabbitMQ and SQS, so a handler can
   * and will run twice for the same event. Guarding the write with the
   * status it expects to find means the second run matches zero rows and
   * the caller can simply drop it — no dedup table, no seen-message set.
   *
   * Passing `userId` additionally scopes the update to its owner, which
   * makes one statement serve as the authorization check, the state check,
   * and the double-tap guard all at once.
   * @param {object} params
   * @param {string} params.id - the row id.
   * @param {string|null} [params.userId] - owner, when the row is user-owned.
   * @param {Record<string, unknown>} [params.where] - extra columns that must
   *   still hold their expected values, e.g. `{ status: 'uploaded' }`.
   * @param {Record<string, unknown>} params.set - columns to write.
   * @param {string|string[]} [params.returning] - columns to return.
   * @param {import('pg').PoolClient|null} [params.client] - transaction client.
   * @returns {Promise<object|null>} the updated row, or null if the row was
   *   already in a different state (or isn't this user's).
   */
  const conditionalUpdate = async ({
    id,
    userId = null,
    where = {},
    set,
    returning = '*',
    client = null,
  }) => {
    const setEntries = Object.entries(set);
    if (setEntries.length === 0) {
      throw new Error('conditionalUpdate requires at least one column to set');
    }

    const values = [];
    const assignments = setEntries.map(([column, value]) => {
      values.push(value);
      return `${assertIdentifier(column)} = $${values.length}`;
    });

    values.push(id);
    const conditions = [`id = $${values.length}`];

    if (userId !== null) {
      values.push(userId);
      conditions.push(`user_id = $${values.length}`);
    }

    for (const [column, value] of Object.entries(where)) {
      values.push(value);
      conditions.push(`${assertIdentifier(column)} = $${values.length}`);
    }

    const text =
      `UPDATE ${tableName} SET ${assignments.join(', ')}` +
      ` WHERE ${conditions.join(' AND ')}` +
      ` RETURNING ${renderColumns(returning)}`;

    const result = await query(text, values, client);
    return result.rows[0] ?? null;
  };

  return { query, findByIdForUser, conditionalUpdate };
}
