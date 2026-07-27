
import 'dotenv/config';
import express from 'express';
import TelegramBot from 'node-telegram-bot-api';

const { TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, WEBHOOK_URL, PORT } = process.env;

if (!TELEGRAM_BOT_TOKEN) {
  throw new Error('TELEGRAM_BOT_TOKEN env var is required');
}
if (!TELEGRAM_WEBHOOK_SECRET) {
  throw new Error('TELEGRAM_WEBHOOK_SECRET env var is required');
}

const bot = new TelegramBot(TELEGRAM_BOT_TOKEN);
const app = express();
app.use(express.json());

const WEBHOOK_PATH = '/telegram/webhook';

app.post(WEBHOOK_PATH, (req, res) => {
  if (req.get('X-Telegram-Bot-Api-Secret-Token') !== TELEGRAM_WEBHOOK_SECRET) {
    res.sendStatus(401);
    return;
  }
  bot.processUpdate(req.body);
  res.sendStatus(200);
});

bot.on('message', (msg) => {
  if (typeof msg.text !== 'string') {
    return;
  }
  bot.sendMessage(msg.chat.id, msg.text);
});

const port = PORT || 5000;
app.listen(port, async () => {
  console.log(`Listening on port ${port}`);

  if (!WEBHOOK_URL) {
    console.log('WEBHOOK_URL not set — skipping setWebHook. Set it and restart to register the webhook with Telegram.');
    return;
  }

  await bot.setWebHook(`${WEBHOOK_URL}${WEBHOOK_PATH}`, {
    secret_token: TELEGRAM_WEBHOOK_SECRET,
  });
  console.log(`Webhook registered at ${WEBHOOK_URL}${WEBHOOK_PATH}`);
});
