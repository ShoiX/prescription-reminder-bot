import pg from 'pg';

/**
 * Creates the connection pool a service's repositories share.
 *
 * One factory here keeps connection settings consistent across every
 * service rather than each composition root inventing its own.
 *
 * Note on ids: `pg` returns `int8` (BIGSERIAL) columns as **strings**, and
 * this deliberately leaves that default alone. Every id in this codebase is
 * a string end to end — a 19-digit id is not safely representable as a JS
 * number, and silently coercing it would corrupt ids at the top of the
 * range rather than fail loudly.
 * @param {object} params
 * @param {string} params.connectionString - Postgres connection URL.
 * @param {number} [params.max] - max clients held open by the pool.
 * @param {number} [params.idleTimeoutMillis] - how long an idle client is kept.
 * @param {number} [params.connectionTimeoutMillis] - how long to wait for a connection.
 * @returns {pg.Pool} the pool, ready to hand to repositories.
 */
export function createPool({
  connectionString,
  max = 10,
  idleTimeoutMillis = 30_000,
  connectionTimeoutMillis = 5_000,
}) {
  return new pg.Pool({ connectionString, max, idleTimeoutMillis, connectionTimeoutMillis });
}
