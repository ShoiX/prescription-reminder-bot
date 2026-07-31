import { describe, expect, it } from 'vitest';
import { assertSageMakerNotification } from '../../../src/sagemaker/notification.schema.js';

const OCR_TOPIC = 'arn:aws:sns:ap-southeast-1:111122223333:paddleocr-vl-success';
const SIG_TOPIC = 'arn:aws:sns:ap-southeast-1:111122223333:medgemma-success';

const CONFIG = {
  allowedTopicArns: [OCR_TOPIC, SIG_TOPIC],
  endpointNames: { ocr: 'prescription-bot-paddleocr-vl', sig: 'prescription-bot-medgemma' },
  asyncBucket: 'prescription-bot-sagemaker-async-111122223333',
  outputPrefixes: { ocr: 'output/paddleocr-vl/', sig: 'output/medgemma/' },
};

/**
 * Builds an SQS body shaped exactly as SNS delivers it with raw message
 * delivery off: the notification is a JSON *string* inside the envelope.
 */
const buildBody = ({ topicArn = OCR_TOPIC, notification = {} } = {}) =>
  JSON.stringify({
    Type: 'Notification',
    MessageId: 'sns-1',
    TopicArn: topicArn,
    Timestamp: '2026-07-30T10:00:00.000Z',
    Message: JSON.stringify({
      inferenceId: 'rx-123-ocr',
      invocationStatus: 'Completed',
      requestParameters: {
        endpointName: 'prescription-bot-paddleocr-vl',
        inputLocation: 's3://prescription-bot-sagemaker-async-111122223333/input/prescriptions/123/source.jpg',
        accept: 'application/json',
      },
      responseParameters: {
        outputLocation: 's3://prescription-bot-sagemaker-async-111122223333/output/paddleocr-vl/abc.out',
        contentType: 'application/json',
      },
      eventTime: '2026-07-30T10:02:00.000Z',
      ...notification,
    }),
  });

const assertBody = (body) => assertSageMakerNotification({ body, ...CONFIG });

describe('assertSageMakerNotification', () => {
  it('accepts a well-formed OCR success notification', () => {
    expect(assertBody(buildBody())).toEqual({
      prescriptionId: '123',
      hop: 'ocr',
      endpointName: 'prescription-bot-paddleocr-vl',
      invocationStatus: 'Completed',
      outputLocation: 's3://prescription-bot-sagemaker-async-111122223333/output/paddleocr-vl/abc.out',
      outputKey: 'output/paddleocr-vl/abc.out',
    });
  });

  it('accepts a failure notification, which carries no output location', () => {
    const body = buildBody({
      topicArn: SIG_TOPIC,
      notification: {
        inferenceId: 'rx-123-sig',
        invocationStatus: 'Failed',
        requestParameters: { endpointName: 'prescription-bot-medgemma' },
        responseParameters: undefined,
        failureReason: 'unsupported content type',
      },
    });

    const result = assertBody(body);
    expect(result).toMatchObject({ hop: 'sig', invocationStatus: 'Failed', outputLocation: null });
  });

  it('does not surface failureReason, which can echo the request back', () => {
    const body = buildBody({
      topicArn: SIG_TOPIC,
      notification: {
        inferenceId: 'rx-123-sig',
        invocationStatus: 'Failed',
        requestParameters: { endpointName: 'prescription-bot-medgemma' },
        responseParameters: undefined,
        failureReason: 'amoxicillin 500mg twice daily',
      },
    });

    expect(JSON.stringify(assertBody(body))).not.toContain('amoxicillin');
  });

  it('flags SageMaker’s own TestNotification instead of rejecting it', () => {
    // AWS publishes this to validate an endpoint's notification config. It
    // is legitimate but carries no inference fields, so rejecting it would
    // fill the dead-letter queue with noise.
    const body = JSON.stringify({
      Type: 'Notification',
      MessageId: 'sns-test',
      TopicArn: OCR_TOPIC,
      Message: JSON.stringify({
        eventVersion: '1.0',
        eventSource: 'aws:sagemaker',
        eventName: 'TestNotification',
      }),
    });

    expect(assertBody(body)).toEqual({ testNotification: true });
  });

  it('still rejects a TestNotification from a topic that is not ours', () => {
    const body = JSON.stringify({
      Type: 'Notification',
      MessageId: 'sns-test',
      TopicArn: 'arn:aws:sns:ap-southeast-1:999999999999:attacker-topic',
      Message: JSON.stringify({ eventName: 'TestNotification' }),
    });

    expect(() => assertBody(body)).toThrow(/unrecognised SNS topic/);
  });

  it('rejects a notification from a topic that is not ours', () => {
    const body = buildBody({ topicArn: 'arn:aws:sns:ap-southeast-1:999999999999:attacker-topic' });
    expect(() => assertBody(body)).toThrow(/unrecognised SNS topic/);
  });

  it('rejects a notification from an endpoint that is not ours', () => {
    const body = buildBody({ notification: { requestParameters: { endpointName: 'someone-elses-endpoint' } } });
    expect(() => assertBody(body)).toThrow(/unrecognised endpoint/);
  });

  it('rejects an inference id this service could not have minted', () => {
    for (const inferenceId of ['manual-test', 'rx-123', 'rx-abc-ocr', 'rx-123-ocr-extra', '']) {
      expect(() => assertBody(buildBody({ notification: { inferenceId } }))).toThrow();
    }
  });

  it('rejects a hop that does not match the endpoint reporting it', () => {
    // A sig-hop id arriving from the OCR endpoint means a misrouted or
    // spoofed subscription.
    const body = buildBody({ notification: { inferenceId: 'rx-123-sig' } });
    expect(() => assertBody(body)).toThrow(/hop does not match/);
  });

  it('rejects an output location in a different bucket', () => {
    const body = buildBody({
      notification: {
        responseParameters: { outputLocation: 's3://attacker-bucket/output/paddleocr-vl/abc.out' },
      },
    });
    expect(() => assertBody(body)).toThrow(/unexpected bucket/);
  });

  it('rejects an output location under the wrong prefix in the right bucket', () => {
    const body = buildBody({
      notification: {
        responseParameters: {
          outputLocation: 's3://prescription-bot-sagemaker-async-111122223333/input/prescriptions/123/source.jpg',
        },
      },
    });
    expect(() => assertBody(body)).toThrow(/unexpected prefix/);
  });

  it('rejects an output location that is not an S3 URI at all', () => {
    const body = buildBody({
      notification: { responseParameters: { outputLocation: 'https://example.com/evil.json' } },
    });
    expect(() => assertBody(body)).toThrow(/not an S3 URI/);
  });

  it('rejects a body that is not JSON', () => {
    expect(() => assertBody('not json')).toThrow();
  });

  it('rejects an envelope whose inner message is not a SageMaker notification', () => {
    const body = JSON.stringify({
      Type: 'Notification',
      MessageId: 'sns-1',
      TopicArn: OCR_TOPIC,
      Message: JSON.stringify({ hello: 'world' }),
    });
    expect(() => assertBody(body)).toThrow();
  });

  it('rejects an unknown invocation status', () => {
    expect(() => assertBody(buildBody({ notification: { invocationStatus: 'Pending' } }))).toThrow();
  });
});
