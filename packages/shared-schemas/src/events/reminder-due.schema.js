import { z } from 'zod';
import { eventBase, idSchema } from './common.js';

/**
 * Published by the scheduler when a dose is due; consumed by the notifier,
 * which sends the reminder message.
 *
 * A pointer, not a payload — same rule as the other two events. The
 * medicine name and its instructions stay in the database, and the notifier
 * reads them back through a user-scoped query, so no medical content enters
 * the broker or its dead-letter queues.
 *
 * `prescriptionId` comes from `eventBase` and is carried even though a
 * reminder is about a dose rather than a prescription: it's reachable via
 * `medications.prescription_id`, it keeps the event shape uniform, and both
 * the publisher and the consumer log it unconditionally.
 */
export const reminderDueSchema = z.object({
  ...eventBase,
  doseId: idSchema,
  medicationId: idSchema,
});
