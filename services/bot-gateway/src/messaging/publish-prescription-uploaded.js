/**
 * STUBBED — logs the prescription.uploaded event it would publish to
 * RabbitMQ, behind the interface a future pass will implement for real
 * once parser-worker actually consumes it via
 * @prescription-bot/shared-messaging. Nothing is actually published yet.
 * @param {{userId: number|string, imageKey: string, logger: {info: Function}}} params
 * @returns {Promise<void>}
 */
export async function publishPrescriptionUploaded({ userId, imageKey, logger }) {
  logger.info('would_publish_prescription_uploaded', { userId, imageKey });
}
