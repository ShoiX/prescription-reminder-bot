import { DISCLAIMER_TEXT } from './start.command.js';

/**
 * @returns {string} the /help reply: what the bot does and how to use it.
 */
export function getHelpMessage() {
  return [
    'This bot reads a photo of your prescription and drafts a medication reminder schedule for you to review.',
    '',
    'How to use it:',
    '1. Send a photo of your prescription (as a photo, not a file).',
    "2. I'll validate and process it — this can take a minute or two.",
    "3. You'll get a summary to confirm before anything is saved — nothing becomes active until you approve it.",
    '',
    DISCLAIMER_TEXT,
  ].join('\n');
}
