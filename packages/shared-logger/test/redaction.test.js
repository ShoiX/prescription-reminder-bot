import { describe, expect, it } from 'vitest';
import { DEFAULT_ALLOWLIST, redactFields } from '../src/redaction.js';

describe('redactFields', () => {
  it('passes allowlisted fields through unchanged', () => {
    expect(redactFields({ prescriptionId: '123', outcome: 'parsed' })).toEqual({
      prescriptionId: '123',
      outcome: 'parsed',
    });
  });

  it('redacts anything not on the allowlist', () => {
    expect(redactFields({ rawText: 'Amoxicillin 500mg BID' })).toEqual({ rawText: '[redacted]' });
  });

  it('keeps model output out of logs by default', () => {
    const redacted = redactFields({
      prescriptionId: '123',
      envelope: { status: 'ok', medications: [{ medicine: 'Amoxicillin 500mg' }] },
      reason: 'could not read the sig line',
    });

    expect(JSON.stringify(redacted)).not.toContain('Amoxicillin');
    expect(JSON.stringify(redacted)).not.toContain('sig line');
  });
});

describe('DEFAULT_ALLOWLIST', () => {
  it('allows the messaging and SageMaker fields the services log', () => {
    for (const field of [
      'eventId',
      'routingKey',
      'queue',
      'attempt',
      'messageId',
      'outcome',
      'endpointName',
      'inferenceId',
      'objectKey',
      'bucket',
      'callbackAction',
      'medicationCount',
      'materialized',
      'reminded',
    ]) {
      expect(DEFAULT_ALLOWLIST.has(field)).toBe(true);
    }
  });

  it('lets the scheduler heartbeat carry real numbers', () => {
    // These are counts derived from rowCount — a cardinality, not content,
    // so there is no path by which a medicine name reaches them. Redacted
    // they made the one line the scheduler logs completely uninformative.
    expect(redactFields({ materialized: 96, reminded: 4 })).toEqual({
      materialized: 96,
      reminded: 4,
    });
  });

  it('never allows a field that can carry extracted text or model output', () => {
    for (const field of [
      'failureReason',
      'reason',
      'rawText',
      'raw_text',
      'medications',
      'medicine',
      'schedule',
      'envelope',
      'rawExtraction',
      'raw_extraction',
      'body',
      'text',
    ]) {
      expect(DEFAULT_ALLOWLIST.has(field)).toBe(false);
    }
  });
});
