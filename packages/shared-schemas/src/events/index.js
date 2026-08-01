import { prescriptionUploadedSchema } from './prescription-uploaded.schema.js';
import { prescriptionParsedSchema } from './prescription-parsed.schema.js';
import { reminderDueSchema } from './reminder-due.schema.js';

/**
 * Routing keys for every event this system publishes.
 *
 * These live here rather than in shared-messaging's topology so that the
 * key and its schema are defined together and can't drift apart, and so the
 * dependency runs one way only: shared-messaging imports shared-schemas,
 * never the reverse. `topology.js` re-exports these, so services still read
 * topology strings from one place.
 */
export const ROUTING_KEYS = Object.freeze({
  PRESCRIPTION_UPLOADED: 'prescription.uploaded',
  PRESCRIPTION_PARSED: 'prescription.parsed',
  REMINDER_DUE: 'reminder.due',
});

/**
 * Routing key → the schema its payload must satisfy. The publisher looks up
 * this map, so publishing to an unknown routing key is a hard error rather
 * than a message nobody can parse; consumers validate against the same
 * entry, which is what makes the contract symmetric.
 * @type {Readonly<Record<string, import('zod').ZodTypeAny>>}
 */
export const EVENT_SCHEMAS = Object.freeze({
  [ROUTING_KEYS.PRESCRIPTION_UPLOADED]: prescriptionUploadedSchema,
  [ROUTING_KEYS.PRESCRIPTION_PARSED]: prescriptionParsedSchema,
  [ROUTING_KEYS.REMINDER_DUE]: reminderDueSchema,
});

export { prescriptionUploadedSchema, prescriptionParsedSchema, reminderDueSchema };
export { idSchema, eventBase } from './common.js';
