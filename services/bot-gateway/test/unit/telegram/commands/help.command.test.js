import { describe, expect, it } from 'vitest';
import { getHelpMessage } from '../../../../src/telegram/commands/help.command.js';

describe('getHelpMessage', () => {
  it('explains what the bot does, how to use it, and includes the disclaimer', () => {
    const message = getHelpMessage();

    expect(message).toContain('reads a photo of your prescription');
    expect(message).toContain('Send a photo of your prescription');
    expect(message).toContain('sample/portfolio project only');
  });
});
