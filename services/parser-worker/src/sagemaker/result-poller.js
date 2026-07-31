import { DeleteMessageCommand, ReceiveMessageCommand } from '@aws-sdk/client-sqs';

const MAX_MESSAGES_PER_RECEIVE = 10;
const RECEIVE_WAIT_SECONDS = 20;
const VISIBILITY_TIMEOUT_SECONDS = 60;

/**
 * Polls the queue that carries SageMaker's async results, on a timer.
 *
 * All four SNS topics (success and error, for both endpoints) fan into one
 * SQS queue, which gives durability the topics alone don't: a notification
 * published while this worker is restarting waits in the queue instead of
 * being lost.
 *
 * Each tick drains the queue and then sweeps stale rows. Results therefore
 * surface up to one interval after the inference actually finished — a
 * deliberate trade of latency for far fewer API calls, on top of a
 * cold start that already takes minutes.
 *
 * Within a tick, `WaitTimeSeconds` is 20 rather than 0: SQS short polling
 * samples only a subset of its servers and can report an empty queue while
 * messages exist, which would strand a result for a whole extra interval.
 * That still means at most one blocking call per tick, not a busy loop.
 * @param {object} params
 * @param {import('@aws-sdk/client-sqs').SQSClient} params.sqs
 * @param {string} params.queueUrl
 * @param {(body: string) => Promise<void>} params.handleNotification
 * @param {() => Promise<void>} params.sweepStale
 * @param {number} [params.intervalMs]
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {{start: Function, stop: Function, runOnce: Function}}
 */
export function createResultPoller({
  sqs,
  queueUrl,
  handleNotification,
  sweepStale,
  intervalMs = 5 * 60_000,
  logger,
}) {
  const controller = new AbortController();
  let timer = null;
  let stopped = false;

  /**
   * Receives and handles messages until the queue reports empty.
   * @returns {Promise<void>}
   */
  const drain = async () => {
    for (;;) {
      const { Messages } = await sqs.send(
        new ReceiveMessageCommand({
          QueueUrl: queueUrl,
          MaxNumberOfMessages: MAX_MESSAGES_PER_RECEIVE,
          WaitTimeSeconds: RECEIVE_WAIT_SECONDS,
          VisibilityTimeout: VISIBILITY_TIMEOUT_SECONDS,
        }),
        { abortSignal: controller.signal },
      );

      if (!Messages || Messages.length === 0) {
        return;
      }

      for (const message of Messages) {
        try {
          await handleNotification(message.Body);
          await sqs.send(
            new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: message.ReceiptHandle }),
          );
        } catch (error) {
          // Deliberately *not* deleted. A message that failed validation is
          // the only evidence of whatever produced it, and a message that
          // failed handling deserves another attempt — the queue's
          // visibility timeout redelivers it, and its redrive policy moves
          // it to the DLQ once it has failed enough times.
          logger.error('sagemaker_notification_failed', {
            messageId: message.MessageId,
            errorMessage: error.message,
          });
        }
      }
    }
  };

  /**
   * One full cycle: drain the queue, then sweep anything stuck.
   * @returns {Promise<void>}
   */
  const runOnce = async () => {
    try {
      await drain();
    } catch (error) {
      if (!stopped) {
        logger.error('sagemaker_result_drain_failed', { errorMessage: error.message });
      }
    }

    try {
      await sweepStale();
    } catch (error) {
      logger.error('stale_sweep_failed', { errorMessage: error.message });
    }
  };

  /**
   * Schedules the next cycle. Timers are chained rather than set on an
   * interval so a slow cycle can never overlap the next one.
   * @returns {void}
   */
  const scheduleNext = () => {
    if (stopped) {
      return;
    }
    timer = setTimeout(async () => {
      await runOnce();
      scheduleNext();
    }, intervalMs);
  };

  return {
    /**
     * Runs a cycle immediately, then every `intervalMs`.
     * @returns {Promise<void>}
     */
    start: async () => {
      logger.info('result_poller_started', { durationMs: intervalMs });
      await runOnce();
      scheduleNext();
    },

    /**
     * Stops polling and aborts any in-flight receive.
     * @returns {void}
     */
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      controller.abort();
    },

    runOnce,
  };
}
