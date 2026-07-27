import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createWebhookRoute } from '../../../src/http/webhook.route.js';

describe('createWebhookRoute', () => {
  const webhookSecret = 'test-secret';

  function buildApp(bot) {
    const app = express();
    app.use(express.json());
    app.use('/telegram/webhook', createWebhookRoute({ bot, webhookSecret }));
    return app;
  }

  it('rejects requests with a missing or wrong secret token', async () => {
    const bot = { processUpdate: vi.fn() };
    const app = buildApp(bot);

    await request(app).post('/telegram/webhook').send({ update_id: 1 }).expect(401);
    await request(app)
      .post('/telegram/webhook')
      .set('X-Telegram-Bot-Api-Secret-Token', 'wrong')
      .send({ update_id: 1 })
      .expect(401);

    expect(bot.processUpdate).not.toHaveBeenCalled();
  });

  it('processes the update and returns 200 when the secret token matches', async () => {
    const bot = { processUpdate: vi.fn() };
    const app = buildApp(bot);
    const update = { update_id: 1 };

    await request(app)
      .post('/telegram/webhook')
      .set('X-Telegram-Bot-Api-Secret-Token', webhookSecret)
      .send(update)
      .expect(200);

    expect(bot.processUpdate).toHaveBeenCalledWith(update);
  });
});
