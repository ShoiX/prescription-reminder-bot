import { InvokeEndpointAsyncCommand } from '@aws-sdk/client-sagemaker-runtime';
import { encodeInferenceId, HOPS } from './inference-id.js';

// Both containers run gunicorn with a 900s timeout; matching it here means
// SageMaker gives up at the same point the container would.
const INVOCATION_TIMEOUT_SECONDS = 900;

/**
 * Builds the client for the two SageMaker Async endpoints.
 *
 * Both calls return as soon as SageMaker has accepted the request — the
 * inference itself runs minutes later and reports back over SNS, so
 * nothing here waits for a result.
 * @param {object} params
 * @param {import('@aws-sdk/client-sagemaker-runtime').SageMakerRuntimeClient} params.client
 * @param {string} params.asyncBucket
 * @param {string} params.ocrEndpointName
 * @param {string} params.sigEndpointName
 * @param {{info: Function}} params.logger
 * @returns {{invokeOcr: Function, invokeSig: Function}}
 */
export function createAsyncInvoker({
  client,
  asyncBucket,
  ocrEndpointName,
  sigEndpointName,
  logger,
}) {
  /**
   * Starts the OCR hop: image in, raw text out.
   * @param {object} params
   * @param {string} params.prescriptionId
   * @param {string} params.inputKey - key of the image in the async bucket.
   * @param {string} params.contentType - the sniffed `image/*` type; the
   *   PaddleOCR container rejects anything that isn't an image type.
   * @returns {Promise<{inferenceId: string, outputLocation: string|undefined}>}
   */
  const invokeOcr = async ({ prescriptionId, inputKey, contentType }) => {
    const inferenceId = encodeInferenceId({ prescriptionId, hop: HOPS.OCR });

    const response = await client.send(
      new InvokeEndpointAsyncCommand({
        EndpointName: ocrEndpointName,
        ContentType: contentType,
        Accept: 'application/json',
        InputLocation: `s3://${asyncBucket}/${inputKey}`,
        InferenceId: inferenceId,
        InvocationTimeoutSeconds: INVOCATION_TIMEOUT_SECONDS,
      }),
    );

    logger.info('ocr_invoked', { prescriptionId, inferenceId, endpointName: ocrEndpointName });
    return { inferenceId, outputLocation: response.OutputLocation };
  };

  /**
   * Starts the structuring hop, fed directly by the OCR hop's own output
   * object. That works because PaddleOCR's async output is already
   * `{"raw_text": ...}` — exactly MedGemma's input shape — so the S3 URI
   * is passed straight through with no download, transform, or re-upload.
   * @param {object} params
   * @param {string} params.prescriptionId
   * @param {string} params.inputLocation - the OCR hop's output S3 URI,
   *   verbatim from its notification.
   * @returns {Promise<{inferenceId: string, outputLocation: string|undefined}>}
   */
  const invokeSig = async ({ prescriptionId, inputLocation }) => {
    const inferenceId = encodeInferenceId({ prescriptionId, hop: HOPS.SIG });

    const response = await client.send(
      new InvokeEndpointAsyncCommand({
        EndpointName: sigEndpointName,
        // Must be exactly 'application/json'. The MedGemma container
        // compares this with `!=` (see infra/sagemaker/containers/medgemma/
        // inference.py), so appending a charset would turn every request
        // into a 415 routed to the error topic.
        ContentType: 'application/json',
        Accept: 'application/json',
        InputLocation: inputLocation,
        InferenceId: inferenceId,
        InvocationTimeoutSeconds: INVOCATION_TIMEOUT_SECONDS,
      }),
    );

    logger.info('sig_invoked', { prescriptionId, inferenceId, endpointName: sigEndpointName });
    return { inferenceId, outputLocation: response.OutputLocation };
  };

  return { invokeOcr, invokeSig };
}
