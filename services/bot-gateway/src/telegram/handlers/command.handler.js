import { getStartMessage } from '../commands/start.command.js';
import { getHelpMessage } from '../commands/help.command.js';

const COMMANDS = {
  '/start': getStartMessage,
  '/help': getHelpMessage,
};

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
