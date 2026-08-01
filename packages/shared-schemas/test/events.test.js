import { describe, expect, it } from 'vitest';
import { EVENT_SCHEMAS, ROUTING_KEYS } from '../src/events/index.js';

const uploaded = {
  eventId: '3f6d4b1e-9a2c-4f7b-8d1e-2c5a7b9f0e13',
  occurredAt: '2026-07-30T10:00:00.000Z',
  prescriptionId: '123',
  userId: '45',
  telegramId: '999999999',
  imageKey: 'prescriptions/45/1730000000000-abc.jpg',
  contentType: 'image/jpeg',
};

const parsed = {
  eventId: '3f6d4b1e-9a2c-4f7b-8d1e-2c5a7b9f0e13',
  occurredAt: '2026-07-30T10:00:00.000Z',
  prescriptionId: '123',
  userId: '45',
  telegramId: '999999999',
  outcome: 'parsed',
};

describe('EVENT_SCHEMAS', () => {
  it('has an entry for every routing key', () => {
    for (const routingKey of Object.values(ROUTING_KEYS)) {
      expect(EVENT_SCHEMAS[routingKey]).toBeDefined();
    }
  });

  it('has no entry for an unknown routing key', () => {
    expect(EVENT_SCHEMAS['medication.expired']).toBeUndefined();
  });
});

describe('prescriptionUploadedSchema', () => {
  const schema = EVENT_SCHEMAS[ROUTING_KEYS.PRESCRIPTION_UPLOADED];

  it('accepts a well-formed event and defaults v to 1', () => {
    expect(schema.parse(uploaded).v).toBe(1);
  });

  it('rejects numeric ids — every id crosses the wire as a string', () => {
    expect(schema.safeParse({ ...uploaded, prescriptionId: 123 }).success).toBe(false);
  });

  it('rejects a content type outside the upload allowlist', () => {
    expect(schema.safeParse({ ...uploaded, contentType: 'application/pdf' }).success).toBe(false);
  });

  it('rejects a missing image key', () => {
    const { imageKey, ...withoutKey } = uploaded;
    expect(schema.safeParse(withoutKey).success).toBe(false);
  });

  it('rejects a non-ISO timestamp', () => {
    expect(schema.safeParse({ ...uploaded, occurredAt: 'yesterday' }).success).toBe(false);
  });
});

describe('reminderDueSchema', () => {
  const schema = EVENT_SCHEMAS[ROUTING_KEYS.REMINDER_DUE];

  const reminder = {
    eventId: '3f6d4b1e-9a2c-4f7b-8d1e-2c5a7b9f0e13',
    occurredAt: '2026-07-30T10:00:00.000Z',
    prescriptionId: '123',
    userId: '45',
    telegramId: '999999999',
    doseId: '77',
    medicationId: '12',
  };

  it('accepts a well-formed reminder and defaults v to 1', () => {
    expect(schema.parse(reminder).v).toBe(1);
  });

  it('requires both the dose and the medication it belongs to', () => {
    for (const key of ['doseId', 'medicationId']) {
      const { [key]: _omitted, ...without } = reminder;
      expect(schema.safeParse(without).success).toBe(false);
    }
  });

  it('rejects numeric ids — every id crosses the wire as a string', () => {
    expect(schema.safeParse({ ...reminder, doseId: 77 }).success).toBe(false);
  });

  it('does not carry the medicine or its instructions — those stay in the database', () => {
    const parsed = schema.parse({ ...reminder, medicine: 'Amoxicillin 500mg', sig: '1 tablet' });
    expect(parsed).not.toHaveProperty('medicine');
    expect(parsed).not.toHaveProperty('sig');
  });
});

describe('prescriptionParsedSchema', () => {
  const schema = EVENT_SCHEMAS[ROUTING_KEYS.PRESCRIPTION_PARSED];

  it('accepts every outcome', () => {
    for (const outcome of ['parsed', 'no_sig_found', 'unreadable', 'failed']) {
      expect(schema.safeParse({ ...parsed, outcome }).success).toBe(true);
    }
  });

  it('rejects an unknown outcome', () => {
    expect(schema.safeParse({ ...parsed, outcome: 'ok' }).success).toBe(false);
  });

  it('does not carry extracted medications — the parse stays in the database', () => {
    const result = schema.parse({ ...parsed, medications: [{ medicine: 'Amoxicillin' }] });
    expect(result).not.toHaveProperty('medications');
  });
});
