import { getStartMessage } from '../commands/start.command.js';
import { getHelpMessage } from '../commands/help.command.js';
import { getDeleteMyDataPrompt } from '../commands/delete-my-data.command.js';
import { DEFAULT_TIMEZONE } from '../../dates/timezone.js';
import { reply } from '../reply.js';

const COMMANDS = {
  '/start': getStartMessage,
  '/help': getHelpMessage,
};

// Shown for anything that isn't a recognised command — which is also when
// someone has just mistyped one, so it lists what's actually available
// rather than only pointing at /help.
const FALLBACK_REPLY = [
  'Send me a photo of your prescription to get started.',
  '',
  'Commands:',
  '/start — what this bot does',
  '/help — how to use it, step by step',
  '/delete_my_data — permanently delete everything I hold about you',
].join('\n');

/**
 * Looks up a handler for a '/'-prefixed command and returns its reply
 * text, or null if the text isn't a recognized command.
 * @param {string} text - the message text (expected to start with '/').
 * @returns {string|null} the reply text, or null if unrecognized.
 */
export function getCommandReply(text) {
  const [command] = text.split(/\s/, 1);
  const handler = COMMANDS[command];
  return handler ? handler() : null;
}

/**
 * Handles a plain text message: replies to a known command, or nudges the
 * user toward sending a photo.
 *
 * `/start` also creates the user's row. It is not the only path that does
 * — ingest creates it too — because Telegram doesn't guarantee `/start`
 * ever fires: a user re-adding the bot, or arriving via a deep link, can
 * send a photo first. Both paths call the same idempotent upsert, so
 * whichever happens first wins and the other is a no-op.
 * @param {object} params
 * @param {import('node-telegram-bot-api')} params.bot
 * @param {object} params.msg - the Telegram message.
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @param {{users: object}} params.deps
 * @returns {Promise<void>}
 */
export async function handleCommandMessage({ bot, msg, logger, deps }) {
  const [command] = msg.text.split(/\s/, 1);

  if (command === '/start') {
    await deps.users.ensure({ telegramId: String(msg.from.id), timezone: DEFAULT_TIMEZONE });
  }

  if (command === '/delete_my_data') {
    const { text, options } = getDeleteMyDataPrompt();
    await reply({ bot, chatId: msg.chat.id, text, logger, options });
    return;
  }

  const commandReply = msg.text.startsWith('/') ? getCommandReply(msg.text) : null;
  await reply({ bot, chatId: msg.chat.id, text: commandReply ?? FALLBACK_REPLY, logger });
}
