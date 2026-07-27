import express from 'express';
import { createWebhookRoute, WEBHOOK_PATH } from './http/webhook.route.js';
import { createHealthRoute } from './http/health.route.js';

/**
 * Assembles the Express app: JSON body parsing, the Telegram webhook route,
 * and a health-check route.
 * @param {{bot: import('node-telegram-bot-api'), webhookSecret: string}} deps
 * @returns {import('express').Express} the configured Express app.
 */
export function createApp({ bot, webhookSecret }) {
  const app = express();
  app.use(express.json());
  app.use(WEBHOOK_PATH, createWebhookRoute({ bot, webhookSecret }));
  app.use('/health', createHealthRoute());
  return app;
}
