import { S3Client } from '@aws-sdk/client-s3';
import { SageMakerRuntimeClient } from '@aws-sdk/client-sagemaker-runtime';
import { SQSClient } from '@aws-sdk/client-sqs';
import { loadEnv } from '@prescription-bot/shared-config';
import { createLogger } from '@prescription-bot/shared-logger';
import { createPool } from '@prescription-bot/shared-db';
import { createConnection, createPublisher } from '@prescription-bot/shared-messaging';
import { createPrescriptionsRepository } from './repositories/prescriptions.repository.js';
import { createAsyncPayloadStore } from './storage/async-payload-store.js';
import { createAsyncInvoker } from './sagemaker/async-invoker.js';
import { createNotificationRouter } from './sagemaker/notification-router.js';
import { createResultPoller } from './sagemaker/result-poller.js';
import { createPublishPrescriptionParsed } from './messaging/publish-prescription-parsed.js';
import { consumePrescriptionUploaded } from './messaging/consume-prescription-uploaded.js';
import { createStartOcr } from './use-cases/start-ocr.js';
import { createHandleOcrResult } from './use-cases/handle-ocr-result.js';
import { createHandleSigResult } from './use-cases/handle-sig-result.js';
import { createFailParse } from './use-cases/fail-parse.js';
import { createSweepStaleParses } from './use-cases/sweep-stale-parses.js';

const env = loadEnv([
  'DATABASE_URL',
  'RABBITMQ_URL',
  'AWS_REGION',
  'PRESCRIPTION_IMAGE_BUCKET',
  'SAGEMAKER_ASYNC_BUCKET',
  'PADDLEOCR_VL_ENDPOINT_NAME',
  'MEDGEMMA_ENDPOINT_NAME',
  'SAGEMAKER_RESULT_QUEUE_URL',
  'SNS_PADDLEOCR_VL_SUCCESS_TOPIC_ARN',
  'SNS_PADDLEOCR_VL_ERROR_TOPIC_ARN',
  'SNS_MEDGEMMA_SUCCESS_TOPIC_ARN',
  'SNS_MEDGEMMA_ERROR_TOPIC_ARN',
]);

const logger = createLogger('parser-worker');

// Without them the SDK falls through to its default credential chain, so
// the same code runs under an instance profile or task role in a deployed
// environment and static keys locally.
const credentials =
  env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY
    ? { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY }
    : undefined;
const awsConfig = credentials ? { region: env.AWS_REGION, credentials } : { region: env.AWS_REGION };

// Where each endpoint writes its async output, per deploy_endpoint.py's
// per-model subfolder under S3_ASYNC_OUTPUT_PATH. Used both to invoke and
// to bound which objects a notification is allowed to point at.
const outputPrefixes = {
  ocr: 'output/paddleocr-vl/',
  sig: 'output/medgemma/',
};

const endpointNames = {
  ocr: env.PADDLEOCR_VL_ENDPOINT_NAME,
  sig: env.MEDGEMMA_ENDPOINT_NAME,
};

const allowedTopicArns = new Set([
  env.SNS_PADDLEOCR_VL_SUCCESS_TOPIC_ARN,
  env.SNS_PADDLEOCR_VL_ERROR_TOPIC_ARN,
  env.SNS_MEDGEMMA_SUCCESS_TOPIC_ARN,
  env.SNS_MEDGEMMA_ERROR_TOPIC_ARN,
]);

const pool = createPool({ connectionString: env.DATABASE_URL });
const connection = createConnection({ url: env.RABBITMQ_URL, logger });
const publisher = createPublisher({ connection, logger });

const prescriptions = createPrescriptionsRepository({ pool });

const payloadStore = createAsyncPayloadStore({
  client: new S3Client(awsConfig),
  sourceBucket: env.PRESCRIPTION_IMAGE_BUCKET,
  asyncBucket: env.SAGEMAKER_ASYNC_BUCKET,
  inputPrefix: env.SAGEMAKER_ASYNC_INPUT_PREFIX || 'input/prescriptions',
  logger,
});

const invoker = createAsyncInvoker({
  client: new SageMakerRuntimeClient(awsConfig),
  asyncBucket: env.SAGEMAKER_ASYNC_BUCKET,
  ocrEndpointName: endpointNames.ocr,
  sigEndpointName: endpointNames.sig,
  logger,
});

const publishParsed = createPublishPrescriptionParsed({ publisher });
const failParse = createFailParse({ prescriptions, publishParsed, logger });

const startOcr = createStartOcr({ prescriptions, payloadStore, invoker, logger });
const handleOcrResult = createHandleOcrResult({ prescriptions, invoker, failParse, logger });
const handleSigResult = createHandleSigResult({
  prescriptions,
  payloadStore,
  publishParsed,
  failParse,
  sigOutputPrefix: outputPrefixes.sig,
  logger,
});

const poller = createResultPoller({
  sqs: new SQSClient(awsConfig),
  queueUrl: env.SAGEMAKER_RESULT_QUEUE_URL,
  intervalMs: Number(env.SAGEMAKER_POLL_INTERVAL_MS || 5 * 60_000),
  handleNotification: createNotificationRouter({
    allowedTopicArns,
    endpointNames,
    asyncBucket: env.SAGEMAKER_ASYNC_BUCKET,
    outputPrefixes,
    handleOcrResult,
    handleSigResult,
    logger,
  }),
  sweepStale: createSweepStaleParses({
    prescriptions,
    failParse,
    staleAfterMs: Number(env.SAGEMAKER_STALE_AFTER_MS || 2 * 3600_000),
    logger,
  }),
  logger,
});

const subscription = await consumePrescriptionUploaded({ connection, startOcr, logger });
await poller.start();

logger.info('parser_worker_started', {});

/**
 * Stops polling and consuming, then closes the broker connection and pool
 * so an in-flight database write isn't cut off mid-statement.
 * @returns {Promise<void>}
 */
const shutdown = async () => {
  logger.info('parser_worker_stopping', {});
  poller.stop();
  await subscription.stop();
  await connection.close();
  await pool.end();
};

process.on('SIGTERM', () => {
  shutdown().finally(() => process.exit(0));
});
process.on('SIGINT', () => {
  shutdown().finally(() => process.exit(0));
});
