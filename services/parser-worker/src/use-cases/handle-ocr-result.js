import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { encodeInferenceId, HOPS } from '../sagemaker/inference-id.js';

/**
 * Builds the handler for a PaddleOCR notification: hand its output object
 * straight to MedGemma.
 *
 * Nothing is downloaded in between. PaddleOCR's async output is already
 * `{"raw_text": ...}`, which is exactly MedGemma's input shape, so the S3
 * URI is forwarded verbatim. That is not only cheaper — it means the
 * extracted prescription text never passes through this process at all,
 * which is the strongest form of "don't log it".
 * @param {object} params
 * @param {{transitionStatus: Function}} params.prescriptions
 * @param {{invokeSig: Function}} params.invoker
 * @param {Function} params.failParse
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {(notification: object) => Promise<void>}
 */
export function createHandleOcrResult({ prescriptions, invoker, failParse, logger }) {
  return async function handleOcrResult(notification) {
    const { prescriptionId, invocationStatus, outputLocation, outputKey, endpointName } = notification;

    if (invocationStatus !== 'Completed' || !outputLocation) {
      // Terminal, not retried: a failed invocation means the container
      // rejected or crashed on this specific input, so re-running it burns
      // another cold start to fail identically. `failureReason` is
      // deliberately not logged — it can echo the request back.
      logger.warn('ocr_invocation_failed', { prescriptionId, endpointName });
      await failParse({
        prescriptionId,
        from: PRESCRIPTION_STATUS.OCR_REQUESTED,
        stage: 'ocr',
        code: 'sagemaker_error',
      });
      return;
    }

    const claimed = await prescriptions.transitionStatus({
      id: prescriptionId,
      from: PRESCRIPTION_STATUS.OCR_REQUESTED,
      to: PRESCRIPTION_STATUS.SIG_REQUESTED,
      merge: {
        ocrOutputKey: outputKey,
        sigInferenceId: encodeInferenceId({ prescriptionId, hop: HOPS.SIG }),
      },
    });

    if (!claimed) {
      logger.info('sig_already_started', { prescriptionId });
      return;
    }

    try {
      await invoker.invokeSig({ prescriptionId, inputLocation: outputLocation });
    } catch (error) {
      await prescriptions.transitionStatus({
        id: prescriptionId,
        from: PRESCRIPTION_STATUS.SIG_REQUESTED,
        to: PRESCRIPTION_STATUS.OCR_REQUESTED,
      });
      throw error;
    }
  };
}
