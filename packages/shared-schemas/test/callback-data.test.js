import { describe, expect, it } from 'vitest';
import {
  CALLBACK_ACTIONS,
  decodeCallbackData,
  encodeCallbackData,
  encodeStopMedicationData,
} from '../src/callback-data.js';

describe('encodeStopMedicationData', () => {
  it('encodes a medication-scoped stop button', () => {
    expect(encodeStopMedicationData({ medicationId: '456' })).toBe('med:456:stopmed');
  });

  it('stays within Telegram’s 64-byte callback_data limit at full width', () => {
    const data = encodeStopMedicationData({ medicationId: '9223372036854775807' });
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
  });

  it('round-trips through decode as a medication id, not a prescription id', () => {
    expect(decodeCallbackData(encodeStopMedicationData({ medicationId: '456' }))).toEqual({
      prescriptionId: null,
      medicationId: '456',
      action: CALLBACK_ACTIONS.STOP_MEDICATION,
      index: null,
    });
  });
});

describe('decodeCallbackData', () => {
  it('keeps prescription and medication ids in separate fields', () => {
    // A single id field meaning different things per action would let an
    // authorization check be scoped against the wrong table.
    const prescription = decodeCallbackData('rx:123:save');
    expect(prescription.prescriptionId).toBe('123');
    expect(prescription.medicationId).toBeNull();

    const medication = decodeCallbackData('med:456:stopmed');
    expect(medication.medicationId).toBe('456');
    expect(medication.prescriptionId).toBeNull();
  });

  it('rejects a stop action carrying a prescription prefix', () => {
    expect(decodeCallbackData('rx:123:stopmed')).toBeNull();
  });

  it('rejects a prescription action carrying a medication prefix', () => {
    expect(decodeCallbackData('med:456:save')).toBeNull();
  });

  it('still decodes every existing prescription action', () => {
    expect(decodeCallbackData('rx:123:t:2')).toMatchObject({ action: 't', index: 2 });
    expect(decodeCallbackData('rx:123:discard')).toMatchObject({ action: 'discard' });
    expect(decodeCallbackData('rx:0:deldata')).toMatchObject({ action: 'deldata' });
  });

  it('rejects malformed data', () => {
    for (const data of ['', 'med:456', 'med:abc:stopmed', 'stopmed', 'med:456:stopmed:1']) {
      expect(decodeCallbackData(data)).toBeNull();
    }
  });

  it('is anchored, so trailing content cannot smuggle a second instruction', () => {
    expect(decodeCallbackData('med:456:stopmed\nmed:999:stopmed')).toBeNull();
  });
});

describe('encodeCallbackData', () => {
  it('is unchanged for prescription-scoped buttons', () => {
    expect(encodeCallbackData({ prescriptionId: '123', action: 't', index: 0 })).toBe('rx:123:t:0');
    expect(encodeCallbackData({ prescriptionId: '123', action: 'save' })).toBe('rx:123:save');
  });
});
