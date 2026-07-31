/**
 * Runs `fn` inside a single transaction on one dedicated client.
 *
 * Used wherever a multi-statement write must be all-or-nothing — confirming
 * a prescription's medications, or deleting a user's data in FK order.
 * The client is always released, including when `fn` throws.
 * @template T
 * @param {import('pg').Pool} pool - the service's pool.
 * @param {(client: import('pg').PoolClient) => Promise<T>} fn - receives the
 *   transaction's client; every statement that must be part of the
 *   transaction has to run through it, not through the pool.
 * @returns {Promise<T>} whatever `fn` resolved to, once committed.
 */
export async function withTransaction(pool, fn) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {
      // The original error is what the caller needs; a rollback that also
      // fails (connection already gone) must not mask it.
    });
    throw error;
  } finally {
    client.release();
  }
}
