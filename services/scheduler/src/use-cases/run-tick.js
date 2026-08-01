import { dailyTimesFor } from '../scheduling/daily-times.js';

/**
 * The dose cap for a schedule, or null when the course isn't counted out.
 *
 * `{kind:'doses', value:N}` is a stopping rule rather than an end date —
 * confirmation deliberately leaves `ends_on` null for it, because N doses
 * finish on whatever day they finish.
 * @param {object} schedule
 * @returns {number|null}
 */
const doseCapFor = (schedule) =>
  schedule.duration?.kind === 'doses' ? schedule.duration.value : null;

/**
 * Builds one scheduler cycle: materialize upcoming doses, then send the
 * ones that are due.
 *
 * Materializing first means a dose created this tick can fire in the same
 * tick if its time has already arrived — relevant for a medication
 * confirmed minutes ago.
 * @param {object} params
 * @param {{findActive: Function, materialize: Function, claimDue: Function}} params.doses
 * @param {(dose: object) => Promise<void>} params.publishReminderDue
 * @param {string} params.timezone
 * @param {number} params.horizonDays
 * @param {number} params.graceMs
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {() => Promise<{materialized: number, reminded: number}>}
 */
export function createRunTick({
  doses,
  publishReminderDue,
  timezone,
  horizonDays,
  graceMs,
  logger,
}) {
  /**
   * Creates any missing doses for every active medication.
   * @returns {Promise<number>} how many doses were created.
   */
  const materializeAll = async () => {
    let afterId = '0';
    let created = 0;

    for (;;) {
      const medications = await doses.findActive({ afterId });
      if (medications.length === 0) {
        return created;
      }

      for (const medication of medications) {
        afterId = medication.id;

        const times = dailyTimesFor(medication.schedule);
        if (times === null) {
          continue;
        }

        try {
          created += await doses.materialize({
            medicationId: medication.id,
            timezone,
            horizonDays,
            times,
            doseCap: doseCapFor(medication.schedule),
            graceMs,
          });
        } catch (error) {
          // One medication with an unexpected schedule shape must not stop
          // the rest from being materialized.
          logger.error('materialize_failed', {
            medicationId: medication.id,
            errorMessage: error.message,
          });
        }
      }
    }
  };

  /**
   * Claims every due dose and announces it.
   * @returns {Promise<number>} how many reminders were published.
   */
  const remindAll = async () => {
    const claimed = await doses.claimDue({ graceMs });
    let published = 0;

    for (const dose of claimed) {
      try {
        await publishReminderDue(dose);
        published += 1;
      } catch (error) {
        // The dose is already marked sent — deliberately, since a lost
        // reminder beats a duplicated one. Log it and move on rather than
        // rolling back and risking a second send on the next tick.
        logger.error('reminder_publish_failed', {
          doseId: dose.dose_id,
          medicationId: dose.medication_id,
          errorMessage: error.message,
        });
      }
    }

    return published;
  };

  return async function runTick() {
    const materialized = await materializeAll();
    const reminded = await remindAll();

    // Logged unconditionally, including the zeroes. Most ticks find nothing
    // to do — the window is already materialized and no dose is due — so
    // suppressing quiet ticks makes a healthy scheduler indistinguishable
    // from a wedged one, and at a 15-minute interval the next real line can
    // be hours away. 96 lines a day is a cheap heartbeat.
    logger.info('tick_completed', { materialized, reminded });

    return { materialized, reminded };
  };
}
