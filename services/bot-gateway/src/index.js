import { loadEnv } from '@prescription-bot/shared-config';
import { createLogger } from '@prescription-bot/shared-logger';
import { createApp } from './app.js';
import { createBot } from './telegram/bot.js';
import { WEBHOOK_PATH } from './http/webhook.route.js';

const env = loadEnv(['TELEGRAM_BOT_TOKEN', 'TELEGRAM_WEBHOOK_SECRET']);
const logger = createLogger('bot-gateway');

const bot = createBot(env.TELEGRAM_BOT_TOKEN, logger);
const app = createApp({ bot, webhookSecret: env.TELEGRAM_WEBHOOK_SECRET });

const port = env.PORT || 5000;

app.listen(port, async () => {
  logger.info('listening', { route: `:${port}` });

  if (!env.WEBHOOK_URL) {
    logger.info('webhook_url_not_set_skipping_registration');
    return;
  }

  const webhookUrl = `${env.WEBHOOK_URL}${WEBHOOK_PATH}`;
  await bot.setWebHook(webhookUrl, { secret_token: env.TELEGRAM_WEBHOOK_SECRET });
  logger.info('webhook_registered');
});
