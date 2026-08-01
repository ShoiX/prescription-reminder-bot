import TelegramBot from 'node-telegram-bot-api';
import { loadEnv } from '@prescription-bot/shared-config';
import { createLogger } from '@prescription-bot/shared-logger';
import { createPool } from '@prescription-bot/shared-db';
import { createConnection } from '@prescription-bot/shared-messaging';
import { createRemindersRepository } from './repositories/reminders.repository.js';
import { createSendReminder } from './use-cases/send-reminder.js';
import { consumeReminderDue } from './messaging/consume-reminder-due.js';

const env = loadEnv(['DATABASE_URL', 'RABBITMQ_URL', 'TELEGRAM_BOT_TOKEN']);
const logger = createLogger('notifier');

const pool = createPool({ connectionString: env.DATABASE_URL });
const connection = createConnection({ url: env.RABBITMQ_URL, logger });

// Send-only: no `bot.on(...)`, no webhook registration. bot-gateway owns
// every inbound update, including the taps on the stop button this service
// attaches to its messages.
//
// This does mean a second service holds the bot token, which the comment in
// bot-gateway's consume-prescription-parsed.js argues against. It is a
// deliberate trade: the alternative is bot-gateway consuming reminder.due
// too, which would collapse the notifier into it entirely.
const bot = new TelegramBot(env.TELEGRAM_BOT_TOKEN);

const subscription = await consumeReminderDue({
  connection,
  sendReminder: createSendReminder({
    bot,
    reminders: createRemindersRepository({ pool }),
    logger,
  }),
  logger,
});

logger.info('notifier_started', {});

/**
 * Stops consuming, then closes the broker connection and pool so an
 * in-flight reminder isn't cut off mid-send.
 * @returns {Promise<void>}
 */
const shutdown = async () => {
  logger.info('notifier_stopping', {});
  await subscription.stop();
  await connection.close();
  await pool.end();
};

process.on('SIGTERM', () => {
  shutdown().finally(() => process.exit(0));
});
process.on('SIGINT', () => {
  shutdown().finally(() => process.exit(0));
});
