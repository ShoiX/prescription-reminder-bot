import { describe, expect, it } from 'vitest';
import { getCommandReply } from '../../../../src/telegram/handlers/command.handler.js';

describe('getCommandReply', () => {
  it('returns the disclaimer for /start', () => {
    expect(getCommandReply('/start')).toContain('sample/portfolio project only');
  });

  it('handles /start followed by extra text/args', () => {
    expect(getCommandReply('/start some args')).toContain('sample/portfolio project only');
  });

  it('returns the help text for /help', () => {
    expect(getCommandReply('/help')).toContain('How to use it');
  });

  it('returns null for an unrecognized command', () => {
    expect(getCommandReply('/unknown')).toBeNull();
  });
});
