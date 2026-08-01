import { loadEnv } from '@prescription-bot/shared-config';
import { createLogger } from '@prescription-bot/shared-logger';
import { createPool } from '@prescription-bot/shared-db';
import { createConnection, createPublisher } from '@prescription-bot/shared-messaging';
import { createApp } from './app.js';
import { createBot } from './telegram/bot.js';
import { WEBHOOK_PATH } from './http/webhook.route.js';
import { createUsersRepository } from './repositories/users.repository.js';
import { createPrescriptionsRepository } from './repositories/prescriptions.repository.js';
import { createMedicationsRepository } from './repositories/medications.repository.js';
import { createDosesRepository } from './repositories/doses.repository.js';
import { createPrescriptionImageStore } from './storage/prescription-image-store.js';
import { consumePrescriptionParsed } from './messaging/consume-prescription-parsed.js';
import { createPresentParseForConfirmation } from './use-cases/present-parse-for-confirmation.js';
import { createToggleMedicationSelection } from './use-cases/toggle-medication-selection.js';
import { createConfirmMedications } from './use-cases/confirm-medications.js';
import { createDiscardPrescription } from './use-cases/discard-prescription.js';
import { createDeleteUserData } from './use-cases/delete-user-data.js';
import { createStopMedication } from './use-cases/stop-medication.js';
import { DEFAULT_TIMEZONE } from './dates/timezone.js';

const env = loadEnv([
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_WEBHOOK_SECRET',
  'DATABASE_URL',
  'RABBITMQ_URL',
  'AWS_REGION',
  'PRESCRIPTION_IMAGE_BUCKET',
]);

const logger = createLogger('bot-gateway');

const pool = createPool({ connectionString: env.DATABASE_URL });
const connection = createConnection({ url: env.RABBITMQ_URL, logger });
const publisher = createPublisher({ connection, logger });

const imageStore = createPrescriptionImageStore({
  region: env.AWS_REGION,
  bucket: env.PRESCRIPTION_IMAGE_BUCKET,
  // Static keys are optional: without them the SDK uses its default
  // credential chain, so a deployed instance profile or task role works
  // with no code change.
  credentials:
    env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY
      ? { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY }
      : undefined,
  logger,
});

const users = createUsersRepository({ pool });
const prescriptions = createPrescriptionsRepository({ pool });
const medications = createMedicationsRepository({ pool });
const doses = createDosesRepository({ pool });

// The bot is built before the use cases that need it, then handed to them
// — the callback handler lives on the bot, and the use cases it dispatches
// to have to be able to edit the message that carried the button.
const deps = {
  users,
  prescriptions,
  imageStore,
  publisher,
  defaultTimezone: DEFAULT_TIMEZONE,
};

const bot = createBot({ token: env.TELEGRAM_BOT_TOKEN, logger, deps });

Object.assign(deps, {
  toggleMedicationSelection: createToggleMedicationSelection({ bot, prescriptions, logger }),
  confirmMedications: createConfirmMedications({
    bot,
    pool,
    prescriptions,
    medications,
    users,
    imageStore,
    logger,
  }),
  discardPrescription: createDiscardPrescription({ bot, prescriptions, imageStore, logger }),
  stopMedication: createStopMedication({ bot, pool, medications, logger }),
  deleteUserData: createDeleteUserData({
    bot,
    pool,
    users,
    prescriptions,
    medications,
    doses,
    imageStore,
    logger,
  }),
});

const app = createApp({ bot, webhookSecret: env.TELEGRAM_WEBHOOK_SECRET });

const port = env.PORT || 5000;

const server = app.listen(port, async () => {
  logger.info('listening', { route: `:${port}` });

  await consumePrescriptionParsed({
    connection,
    presentParseForConfirmation: createPresentParseForConfirmation({ bot, prescriptions, logger }),
    logger,
  });

  if (!env.WEBHOOK_URL) {
    logger.info('webhook_url_not_set_skipping_registration');
    return;
  }

  const webhookUrl = `${env.WEBHOOK_URL}${WEBHOOK_PATH}`;
  await bot.setWebHook(webhookUrl, { secret_token: env.TELEGRAM_WEBHOOK_SECRET });
  logger.info('webhook_registered');
});

/**
 * Closes the HTTP server, broker connection, and pool so an in-flight
 * confirmation isn't cut off mid-transaction.
 * @returns {Promise<void>}
 */
const shutdown = async () => {
  logger.info('bot_gateway_stopping', {});
  server.close();
  await connection.close();
  await pool.end();
};

process.on('SIGTERM', () => {
  shutdown().finally(() => process.exit(0));
});
process.on('SIGINT', () => {
  shutdown().finally(() => process.exit(0));
});
