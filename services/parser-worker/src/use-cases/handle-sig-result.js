import { modelOutputSchema, PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';

/**
 * Maps a validated envelope status to the event outcome bot-gateway acts on.
 * @param {string} status - the envelope's `status`.
 * @returns {string} the `prescription.parsed` outcome.
 */
const outcomeForStatus = (status) => (status === 'ok' ? 'parsed' : status);

/**
 * Builds the handler for a MedGemma notification: validate the envelope,
 * store it, and tell bot-gateway there is something to show the user.
 *
 * This is the only place model output is read, and it is treated as
 * untrusted throughout. A 200 from the container proves nothing — on its
 * own JSON parse failure MedGemma emits `{"status":"unreadable"}` itself —
 * so the envelope is validated against the schema before it is stored, and
 * only the *parsed* result is persisted, never the raw bytes.
 * @param {object} params
 * @param {{transitionStatus: Function, findById: Function}} params.prescriptions
 * @param {{readJsonObject: Function}} params.payloadStore
 * @param {Function} params.publishParsed
 * @param {Function} params.failParse
 * @param {string} params.sigOutputPrefix
 * @param {{info: Function, warn: Function, error: Function}} params.logger
 * @returns {(notification: object) => Promise<void>}
 */
export function createHandleSigResult({
  prescriptions,
  payloadStore,
  publishParsed,
  failParse,
  sigOutputPrefix,
  logger,
}) {
  return async function handleSigResult(notification) {
    const { prescriptionId, invocationStatus, outputLocation, outputKey, endpointName } = notification;

    if (invocationStatus !== 'Completed' || !outputLocation) {
      logger.warn('sig_invocation_failed', { prescriptionId, endpointName });
      await failParse({
        prescriptionId,
        from: PRESCRIPTION_STATUS.SIG_REQUESTED,
        stage: 'sig',
        code: 'sagemaker_error',
      });
      return;
    }

    let envelope;
    try {
      const raw = await payloadStore.readJsonObject({
        s3Uri: outputLocation,
        expectedKeyPrefix: sigOutputPrefix,
      });
      envelope = modelOutputSchema.parse(raw);
    } catch (error) {
      // A fixed code, never the underlying message: both zod errors and
      // JSON parse errors quote the offending value, which here is model
      // output read off a prescription.
      logger.error('model_output_invalid', {
        prescriptionId,
        errorMessage: 'model_output_schema_invalid',
      });
      await failParse({
        prescriptionId,
        from: PRESCRIPTION_STATUS.SIG_REQUESTED,
        stage: 'sig',
        code: 'invalid_envelope',
      });
      return;
    }

    const outcome = outcomeForStatus(envelope.status);
    const to = envelope.status === 'ok' ? PRESCRIPTION_STATUS.PARSED : PRESCRIPTION_STATUS.UNPARSEABLE;

    const claimed = await prescriptions.transitionStatus({
      id: prescriptionId,
      from: PRESCRIPTION_STATUS.SIG_REQUESTED,
      to,
      merge: { v: 1, parsedAt: new Date().toISOString(), envelope, sigOutputKey: outputKey },
    });

    if (claimed) {
      await publishParsed({ row: claimed, outcome });
      logger.info('prescription_parsed', {
        prescriptionId,
        outcome,
        medicationCount: envelope.status === 'ok' ? envelope.medications.length : 0,
      });
      return;
    }

    // The row was already written but this notification is being handled
    // again — which happens when the database commit succeeded and the
    // publish (or the message delete) did not. Re-publishing is safe:
    // bot-gateway's own conditional claim absorbs the duplicate. This is
    // what closes the "committed but never announced" gap without needing
    // a transactional outbox.
    const existing = await prescriptions.findById({ id: prescriptionId });
    const alreadyDone =
      existing?.status === PRESCRIPTION_STATUS.PARSED ||
      existing?.status === PRESCRIPTION_STATUS.UNPARSEABLE;

    if (alreadyDone) {
      logger.info('prescription_parsed_republished', { prescriptionId });
      await publishParsed({
        row: existing,
        outcome: outcomeForStatus(existing.raw_extraction?.envelope?.status ?? 'ok'),
      });
      return;
    }

    logger.warn('sig_result_ignored', { prescriptionId, status: existing?.status });
  };
}
