import { Router } from 'express';

export const WEBHOOK_PATH = '/telegram/webhook';

/**
 * Builds the Telegram webhook route. Every request is rejected unless its
 * X-Telegram-Bot-Api-Secret-Token header matches the configured secret —
 * webhook/callback data is never trusted for authorization by itself.
 * @param {{bot: import('node-telegram-bot-api'), webhookSecret: string}} deps
 * @returns {import('express').Router} router handling POST / (mounted at WEBHOOK_PATH).
 */
export function createWebhookRoute({ bot, webhookSecret }) {
  const router = Router();

  router.post('/', (req, res) => {
    if (req.get('X-Telegram-Bot-Api-Secret-Token') !== webhookSecret) {
      res.sendStatus(401);
      return;
    }
    bot.processUpdate(req.body);
    res.sendStatus(200);
  });

  return router;
}
