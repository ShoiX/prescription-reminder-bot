import { describe, expect, it } from 'vitest';
import { getStartMessage } from '../../../../src/telegram/commands/start.command.js';

describe('getStartMessage', () => {
  it('includes the sample-project disclaimer and an instruction to send a photo', () => {
    const message = getStartMessage();

    expect(message).toContain('sample/portfolio project only');
    expect(message).toContain('Send me a photo');
  });
});
