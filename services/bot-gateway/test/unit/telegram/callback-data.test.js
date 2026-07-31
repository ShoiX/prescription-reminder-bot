import { describe, expect, it } from 'vitest';
import {
  CALLBACK_ACTIONS,
  decodeCallbackData,
  encodeCallbackData,
} from '../../../src/telegram/callback-data.js';

describe('encodeCallbackData', () => {
  it('encodes a toggle with its index', () => {
    expect(encodeCallbackData({ prescriptionId: '123', action: CALLBACK_ACTIONS.TOGGLE, index: 0 })).toBe(
      'rx:123:t:0',
    );
  });

  it('encodes an action with no index', () => {
    expect(encodeCallbackData({ prescriptionId: '123', action: CALLBACK_ACTIONS.SAVE })).toBe('rx:123:save');
  });

  it('stays within Telegram’s 64-byte callback_data limit at full width', () => {
    const data = encodeCallbackData({
      prescriptionId: '9223372036854775807',
      action: CALLBACK_ACTIONS.TOGGLE,
      index: 19,
    });
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
  });

  it('round-trips through decode', () => {
    const data = encodeCallbackData({ prescriptionId: '123', action: CALLBACK_ACTIONS.TOGGLE, index: 2 });
    expect(decodeCallbackData(data)).toEqual({ prescriptionId: '123', action: 't', index: 2 });
  });
});

describe('decodeCallbackData', () => {
  it('decodes an action with no index as a null index', () => {
    expect(decodeCallbackData('rx:123:discard')).toEqual({
      prescriptionId: '123',
      action: 'discard',
      index: null,
    });
  });

  it('rejects malformed data', () => {
    for (const data of ['', 'rx:123', 'rx:abc:save', 'rx:123:explode', 'nope:123:save', 'rx:123:t:x']) {
      expect(decodeCallbackData(data)).toBeNull();
    }
  });

  it('rejects a missing payload rather than throwing', () => {
    expect(decodeCallbackData(undefined)).toBeNull();
  });

  it('rejects an index beyond the largest possible medication list', () => {
    expect(decodeCallbackData('rx:123:t:99')).toBeNull();
  });

  it('is anchored, so trailing content cannot smuggle a second instruction', () => {
    expect(decodeCallbackData('rx:123:save\nrx:999:save')).toBeNull();
  });
});
