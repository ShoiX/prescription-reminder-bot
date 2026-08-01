import { describe, expect, it } from 'vitest';
import {
  CALLBACK_ACTIONS,
  decodeCallbackData,
  encodeCallbackData,
  encodeStopMedicationData,
} from '../../../src/telegram/callback-data.js';

// The implementation moved to @prescription-bot/shared-schemas, where the
// notifier can reach it too — behaviour is covered by that package's own
// tests. What matters here is that this service's import path still works,
// since every existing call site depends on it.
describe('callback-data re-export', () => {
  it('exposes the actions, including the one the notifier builds', () => {
    expect(CALLBACK_ACTIONS.SAVE).toBe('save');
    expect(CALLBACK_ACTIONS.STOP_MEDICATION).toBe('stopmed');
  });

  it('round-trips a prescription action', () => {
    expect(decodeCallbackData(encodeCallbackData({ prescriptionId: '123', action: 't', index: 0 })))
      .toMatchObject({ prescriptionId: '123', action: 't', index: 0 });
  });

  it('round-trips a medication action', () => {
    expect(decodeCallbackData(encodeStopMedicationData({ medicationId: '456' }))).toMatchObject({
      medicationId: '456',
      action: 'stopmed',
    });
  });

  it('still rejects malformed data', () => {
    expect(decodeCallbackData('garbage')).toBeNull();
  });
});
