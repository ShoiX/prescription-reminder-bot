import { z } from 'zod';
import { scheduleSchema } from './schedule.schema.js';

/**
 * One drug read off a prescription. A prescription commonly lists several,
 * and a medication the model can't read confidently is left out of the
 * array rather than guessed.
 */
export const medicationSchema = z.object({
  medicine: z.string().min(1).max(200),
  schedule: scheduleSchema,
});

/**
 * The structuring model's output envelope — the boundary where untrusted
 * model output becomes data this system will act on. parser-worker must
 * validate against this before the payload is used anywhere, because the
 * MedGemma container returns HTTP 200 even when it failed: on its own JSON
 * parse failure it emits `{"status":"unreadable", ...}` itself, so a 200 is
 * not proof of a usable envelope.
 *
 * Both non-`ok` statuses surface the same UX — prompt the user to retake or
 * crop the photo. Nothing is ever guessed when the model isn't confident.
 *
 * This uses zod's default `.strip()` rather than `.strict()`, on purpose. A
 * stray extra key from a 4B model would otherwise turn an otherwise-correct
 * parse into a "retake your photo" for the user. Stripping is safe here
 * precisely because callers persist the *parsed* result and never the raw
 * input, so unknown keys are dropped rather than stored. Do not "harden"
 * this to `.strict()`.
 */
export const modelOutputSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    medications: z.array(medicationSchema).min(1).max(20),
  }),
  z.object({
    status: z.literal('no_sig_found'),
    reason: z.string().max(1000).optional(),
  }),
  z.object({
    status: z.literal('unreadable'),
    reason: z.string().max(1000).optional(),
  }),
]);
