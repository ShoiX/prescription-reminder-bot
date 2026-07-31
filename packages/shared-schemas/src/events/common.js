import { z } from 'zod';

/**
 * A database id as it crosses a service boundary.
 *
 * Every id in this system is a string, not a number: `pg` returns `int8`
 * (BIGSERIAL) columns as strings by default, and that default is worth
 * keeping — a 19-digit id is not safely representable as a JS number.
 */
export const idSchema = z.string().regex(/^\d{1,19}$/, 'expected a numeric id as a string');

/**
 * Fields shared by every event this system publishes. `eventId` exists for
 * tracing a single logical event across services; it is not a dedup key —
 * idempotency comes from conditional status transitions at the consumer,
 * not from remembering which events have been seen.
 */
export const eventBase = {
  v: z.literal(1).default(1),
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  prescriptionId: idSchema,
  userId: idSchema,
  telegramId: idSchema,
};
