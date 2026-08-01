import { z } from 'zod';

/**
 * A local wall-clock time of day, `HH:MM` on a 24-hour clock.
 *
 * Critical invariant (CLAUDE.md "Schedule JSON shape"): schedule times are
 * stored as local wall-clock strings and resolved to UTC instants only at
 * dose-materialization time. Never pre-resolve a time here — doing so
 * breaks under DST changes and when the user travels.
 * @type {import('zod').ZodString}
 */
export const HHMM = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected a local wall-clock time as HH:MM');

/**
 * How long a medication runs for: a number of days, a number of doses, or
 * open-ended.
 *
 * Absent is NOT the same as `ongoing`, and the difference decides whether
 * the user gets reminders at all. `ongoing` means the prescription said to
 * keep taking it, so the scheduler reminds indefinitely (every reminder
 * carries a stop button). Absent means the model read no duration — the
 * course length is unknown, so no doses are materialized rather than
 * guessing at a schedule to nag about.
 */
export const durationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('days'), value: z.number().int().min(1).max(365) }),
  z.object({ kind: z.literal('doses'), value: z.number().int().min(1).max(365) }),
  z.object({ kind: z.literal('ongoing') }),
]);

/**
 * How much to take per dose, e.g. `{ amount: 1, unit: 'tablet' }`.
 */
export const doseSchema = z.object({
  amount: z.number().finite().positive().max(1000),
  unit: z.string().min(1).max(32),
});

/**
 * Timing relative to meals, when the prescription specifies one.
 */
export const foodSchema = z.enum(['before_meal', 'after_meal', 'with_food']);

/** Fields every schedule kind shares. */
const scheduleBase = {
  v: z.literal(1).default(1),
  duration: durationSchema.optional(),
  dose: doseSchema.optional(),
  food: foodSchema.nullish(),
};

/**
 * The dosing schedule stored as `jsonb` on `medications.schedule`. A
 * discriminated union on `kind` covering the common outpatient patterns:
 * explicit times of day, a fixed interval anchored to a first dose, or PRN.
 *
 * `as_needed` deliberately carries no times — PRN medications produce no
 * reminders; they're logged, not nagged.
 *
 * The bounds on every array and string are load-bearing, not decoration:
 * this schema validates model output, which is untrusted input, and an
 * unbounded `times` array becomes an unbounded set of reminders.
 */
export const scheduleSchema = z.discriminatedUnion('kind', [
  z.object({
    ...scheduleBase,
    kind: z.literal('fixed_times'),
    times: z
      .array(HHMM)
      .min(1)
      .max(12)
      .refine((times) => new Set(times).size === times.length, {
        message: 'times must not repeat',
      }),
  }),
  z.object({
    ...scheduleBase,
    kind: z.literal('every_x_hours'),
    interval_hours: z.number().int().min(1).max(24),
    anchor: HHMM,
  }),
  z.object({
    ...scheduleBase,
    kind: z.literal('as_needed'),
  }),
]);
