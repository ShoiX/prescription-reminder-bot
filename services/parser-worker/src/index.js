// TODO: not yet implemented. Per CLAUDE.md/README.md this service should:
//  1. Consume `prescription.uploaded` from RabbitMQ (shared-messaging).
//  2. Upload the referenced image to S3.
//  3. Invoke the SageMaker Async Inference endpoint (PaddleOCR-VL + MedGemma).
//  4. Await the result via the SNS success/failure topic.
//  5. Validate the model output envelope against shared-schemas'
//     model-output schema before using it anywhere.
//  6. Publish `prescription.parsed`.
// See services/bot-gateway/src for the composition-root/layering pattern
// (index.js -> transport adapters -> use-cases -> repositories) to follow.
