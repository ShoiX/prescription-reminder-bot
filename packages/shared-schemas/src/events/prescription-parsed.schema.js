import { z } from 'zod';
import { eventBase } from './common.js';

/**
 * Published by parser-worker once a prescription reaches a terminal parse
 * outcome; consumed by bot-gateway to show the user either a confirmation
 * keyboard or a retake prompt.
 *
 * Like `prescription.uploaded` this is a pointer, not a payload: the parsed
 * medications live in `prescriptions.raw_extraction` and bot-gateway reads
 * them back through a user-scoped repository call. That keeps model output
 * out of the broker and means the authorization scoping rule applies to the
 * AMQP path for free.
 *
 * `no_sig_found` and `unreadable` are distinct here only for logging — both
 * must surface the identical "retake the photo" UX to the user.
 */
export const prescriptionParsedSchema = z.object({
  ...eventBase,
  outcome: z.enum(['parsed', 'no_sig_found', 'unreadable', 'failed']),
});
