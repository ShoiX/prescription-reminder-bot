import { z } from 'zod';

/**
 * The lifecycle of a `prescriptions` row, from upload through to the user's
 * confirmation. `prescriptions.status` is a free-text `TEXT` column with no
 * CHECK constraint (the DB schema is locked), so this constant is the only
 * definition of the vocabulary — and it's a cross-service contract, which
 * is why it lives in shared-schemas rather than in either service.
 *
 * Transitions, all performed as conditional updates
 * (`WHERE id = $1 AND status = $2`) so that at-least-once redelivery of an
 * AMQP or SQS message cannot repeat a side effect:
 *
 *   uploaded ─► ocr_requested ─► sig_requested ─► parsed ─► awaiting_confirmation
 *                                                              ├─► confirmed
 *                                                              └─► discarded
 *                              └─► unparseable ─► unparseable_notified
 *                              └─► failed ─────► failed_notified
 *
 * `failed` is terminal: a failed prescription is never re-driven. The user
 * retakes the photo, which creates a new row with a new id — that's what
 * keeps SageMaker `InferenceId`s unique across attempts.
 * @type {Readonly<Record<string, string>>}
 */
export const PRESCRIPTION_STATUS = Object.freeze({
  UPLOADED: 'uploaded',
  OCR_REQUESTED: 'ocr_requested',
  SIG_REQUESTED: 'sig_requested',
  PARSED: 'parsed',
  UNPARSEABLE: 'unparseable',
  FAILED: 'failed',
  AWAITING_CONFIRMATION: 'awaiting_confirmation',
  UNPARSEABLE_NOTIFIED: 'unparseable_notified',
  FAILED_NOTIFIED: 'failed_notified',
  CONFIRMED: 'confirmed',
  DISCARDED: 'discarded',
});

/**
 * The two statuses a prescription can sit in while an inference is in
 * flight. The staleness sweep looks for rows stuck in these.
 * @type {readonly string[]}
 */
export const IN_FLIGHT_STATUSES = Object.freeze([
  PRESCRIPTION_STATUS.OCR_REQUESTED,
  PRESCRIPTION_STATUS.SIG_REQUESTED,
]);

/**
 * Validates a status string read back out of the database.
 * @type {import('zod').ZodEnum<any>}
 */
export const prescriptionStatusSchema = z.enum(Object.values(PRESCRIPTION_STATUS));
