/**
 * Runs one job on a fixed interval.
 *
 * Timers are chained rather than set on an interval so a slow cycle can
 * never overlap the next one — with two schedulers materializing the same
 * window concurrently the unique constraint would absorb it, but the
 * database work would be pure waste.
 *
 * Mirrors `parser-worker/src/sagemaker/result-poller.js`; `runOnce` is
 * exported so a test can drive a single cycle without timers.
 * @param {object} params
 * @param {() => Promise<unknown>} params.runOnce - one cycle.
 * @param {number} params.intervalMs
 * @param {string} params.name - used in the start/failure log lines.
 * @param {{info: Function, error: Function}} params.logger
 * @returns {{start: Function, stop: Function}}
 */
export function createTicker({ runOnce, intervalMs, name, logger }) {
  let timer = null;
  let stopped = false;

  /**
   * Runs one cycle, swallowing failures so the ticker survives them.
   * @returns {Promise<void>}
   */
  const runGuarded = async () => {
    try {
      await runOnce();
    } catch (error) {
      if (!stopped) {
        logger.error(`${name}_failed`, { errorMessage: error.message });
      }
    }
  };

  /**
   * Arms the next cycle, only after the previous one has finished.
   * @returns {void}
   */
  const scheduleNext = () => {
    if (stopped) {
      return;
    }
    timer = setTimeout(async () => {
      await runGuarded();
      scheduleNext();
    }, intervalMs);
  };

  return {
    /**
     * Runs a cycle immediately, then every `intervalMs`.
     * @returns {Promise<void>}
     */
    start: async () => {
      logger.info(`${name}_started`, { durationMs: intervalMs });
      await runGuarded();
      scheduleNext();
    },

    /**
     * Stops the loop. An in-flight cycle finishes on its own.
     * @returns {void}
     */
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
