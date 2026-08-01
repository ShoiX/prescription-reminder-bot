import { loadEnv } from '@prescription-bot/shared-config';
import { createLogger } from '@prescription-bot/shared-logger';
import { createPool } from '@prescription-bot/shared-db';
import { createConnection, createPublisher } from '@prescription-bot/shared-messaging';
import { DELIVERY_GRACE_MS } from '@prescription-bot/shared-schemas';
import { createDosesRepository } from './repositories/doses.repository.js';
import { createPublishReminderDue } from './messaging/publish-reminder-due.js';
import { createRunTick } from './use-cases/run-tick.js';
import { createTicker } from './ticker.js';

const DEFAULT_TICK_INTERVAL_MS = 15 * 60_000;
const DEFAULT_HORIZON_DAYS = 7;

const env = loadEnv(['DATABASE_URL', 'RABBITMQ_URL', 'APP_TIMEZONE']);
const logger = createLogger('scheduler');

const pool = createPool({ connectionString: env.DATABASE_URL });
const connection = createConnection({ url: env.RABBITMQ_URL, logger });
const publisher = createPublisher({ connection, logger });

const runTick = createRunTick({
  doses: createDosesRepository({ pool }),
  publishReminderDue: createPublishReminderDue({ publisher }),
  // One timezone for the whole system, from the environment. Passed
  // straight into SQL, where Postgres does the conversion.
  timezone: env.APP_TIMEZONE,
  horizonDays: Number(env.SCHEDULER_HORIZON_DAYS || DEFAULT_HORIZON_DAYS),
  graceMs: DELIVERY_GRACE_MS,
  logger,
});

const ticker = createTicker({
  runOnce: runTick,
  intervalMs: Number(env.SCHEDULER_TICK_INTERVAL_MS || DEFAULT_TICK_INTERVAL_MS),
  name: 'scheduler_tick',
  logger,
});

// Fail at boot rather than on the first tick if the timezone is unusable —
// otherwise every dose would be materialized at the wrong instant, quietly.
const timezoneProbe = await pool.query('SELECT now() AT TIME ZONE $1', [env.APP_TIMEZONE]);
if (!timezoneProbe.rows[0]) {
  throw new Error(`APP_TIMEZONE ${env.APP_TIMEZONE} is not usable by Postgres`);
}

await connection.getChannel();
await ticker.start();

logger.info('scheduler_started', {});

/**
 * Stops the ticker, then closes the broker connection and pool so an
 * in-flight materialization isn't cut off mid-statement.
 * @returns {Promise<void>}
 */
const shutdown = async () => {
  logger.info('scheduler_stopping', {});
  ticker.stop();
  await connection.close();
  await pool.end();
};

process.on('SIGTERM', () => {
  shutdown().finally(() => process.exit(0));
});
process.on('SIGINT', () => {
  shutdown().finally(() => process.exit(0));
});
