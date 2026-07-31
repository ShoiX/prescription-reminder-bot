import { HOPS } from './inference-id.js';
import { assertSageMakerNotification } from './notification.schema.js';

/**
 * Builds the function that turns one raw SQS message body into a call to
 * the right hop handler.
 *
 * Validation and routing are one step because the same field decides both:
 * a message is only routable once we know which of our endpoints produced
 * it, and knowing that is itself part of trusting it.
 *
 * Throwing here is meaningful — the poller responds by leaving the message
 * on the queue, so a rejected message ends up in the dead-letter queue
 * where it can be inspected rather than silently discarded.
 * @param {object} params
 * @param {Set<string>|string[]} params.allowedTopicArns
 * @param {{ocr: string, sig: string}} params.endpointNames
 * @param {string} params.asyncBucket
 * @param {{ocr: string, sig: string}} params.outputPrefixes
 * @param {Function} params.handleOcrResult
 * @param {Function} params.handleSigResult
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {(body: string) => Promise<void>}
 */
export function createNotificationRouter({
  allowedTopicArns,
  endpointNames,
  asyncBucket,
  outputPrefixes,
  handleOcrResult,
  handleSigResult,
  logger,
}) {
  return async function routeNotification(body) {
    const notification = assertSageMakerNotification({
      body,
      allowedTopicArns,
      endpointNames,
      asyncBucket,
      outputPrefixes,
    });

    // Returning without throwing tells the poller to delete the message.
    // Nothing to correlate — it isn't tied to a prescription.
    if (notification.testNotification) {
      logger.info('sagemaker_test_notification_discarded', {});
      return;
    }

    logger.info('sagemaker_notification_received', {
      prescriptionId: notification.prescriptionId,
      endpointName: notification.endpointName,
      inferenceId: `rx-${notification.prescriptionId}-${notification.hop}`,
      status: notification.invocationStatus,
    });

    if (notification.hop === HOPS.OCR) {
      await handleOcrResult(notification);
      return;
    }

    await handleSigResult(notification);
  };
}
