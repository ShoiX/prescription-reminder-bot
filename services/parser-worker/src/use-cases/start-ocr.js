import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { encodeInferenceId, HOPS } from '../sagemaker/inference-id.js';

/**
 * Builds the handler for `prescription.uploaded`: copy the image where
 * SageMaker can read it, and start the OCR hop.
 *
 * The status is claimed *before* the endpoint is invoked. AMQP delivery is
 * at-least-once, so without that claim a redelivered event would invoke
 * the endpoint a second time — a wasted cold start and a duplicate
 * notification. The claim also means the rollback below is safe: if the
 * invoke fails, putting the status back is what lets the retry try again.
 * @param {object} params
 * @param {{transitionStatus: Function}} params.prescriptions
 * @param {{copyImageToAsyncInput: Function}} params.payloadStore
 * @param {{invokeOcr: Function}} params.invoker
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {(event: object) => Promise<void>}
 */
export function createStartOcr({ prescriptions, payloadStore, invoker, logger }) {
  return async function startOcr(event) {
    const { prescriptionId, imageKey, contentType } = event;

    const claimed = await prescriptions.transitionStatus({
      id: prescriptionId,
      from: PRESCRIPTION_STATUS.UPLOADED,
      to: PRESCRIPTION_STATUS.OCR_REQUESTED,
      // The inference id is derived from the prescription id, so it's
      // known before the call is made and can be recorded in the same
      // statement as the claim.
      merge: { ocrInferenceId: encodeInferenceId({ prescriptionId, hop: HOPS.OCR }) },
    });

    if (!claimed) {
      logger.info('ocr_already_started', { prescriptionId, eventId: event.eventId });
      return;
    }

    try {
      const { inputKey } = await payloadStore.copyImageToAsyncInput({
        prescriptionId,
        imageKey,
        contentType,
      });
      await invoker.invokeOcr({ prescriptionId, inputKey, contentType });
    } catch (error) {
      await prescriptions.transitionStatus({
        id: prescriptionId,
        from: PRESCRIPTION_STATUS.OCR_REQUESTED,
        to: PRESCRIPTION_STATUS.UPLOADED,
      });
      throw error;
    }
  };
}
