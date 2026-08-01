import { z } from 'zod';

/**
 * The lifecycle of a `doses` row. `doses.status` is a free-text `TEXT`
 * column with no CHECK constraint (the DB schema is locked), so this
 * constant is the only definition of the vocabulary — and it's a
 * cross-service contract, which is why it lives here rather than in the
 * scheduler.
 *
 *   pending ──► sent
 *
 * Two states, deliberately. The scheduler marks a dose `sent` *before*
 * publishing `reminder.due`, so a crash between the two costs a missed
 * reminder rather than a duplicate one — the safe direction for a
 * medication prompt, and the reason no intermediate `claimed` state is
 * needed.
 *
 * There is no `missed` state either. A dose whose time passed by more than
 * the delivery grace window simply stops matching the claim query and stays
 * `pending` forever, which is already an accurate record: it was scheduled
 * and never sent. Adding a status would mean a second write path to
 * maintain for no extra information.
 * @type {Readonly<Record<string, string>>}
 */
export const DOSE_STATUS = Object.freeze({
  PENDING: 'pending',
  SENT: 'sent',
});

/**
 * How late a dose may be and still be worth sending.
 *
 * Reminders are only actionable near their time. Without this bound, a
 * scheduler that was down for hours would come back and fire every missed
 * dose at once — and a user who "catches up" on that burst takes doses far
 * closer together than the prescription allows, which is precisely what
 * dose spacing exists to prevent.
 * @type {number}
 */
export const DELIVERY_GRACE_MS = 2 * 60 * 60 * 1000;

/**
 * Validates a status string read back out of the database.
 * @type {import('zod').ZodEnum<any>}
 */
export const doseStatusSchema = z.enum(Object.values(DOSE_STATUS));
