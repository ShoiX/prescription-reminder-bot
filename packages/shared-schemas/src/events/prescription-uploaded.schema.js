import { z } from 'zod';
import { eventBase } from './common.js';

/**
 * Published by bot-gateway once a prescription photo is stored in S3 and
 * its row exists; consumed by parser-worker to start the OCR hop.
 *
 * This is a pointer, not a payload — it carries no extracted text and no
 * image bytes, only enough to locate the row and the object. Keeping
 * medical content out of the broker keeps it out of the dead-letter queue
 * and the RabbitMQ management UI too.
 *
 * `contentType` is the type sniffed from the image's magic bytes at
 * ingest, never a client-claimed one, and parser-worker passes it straight
 * to the OCR endpoint, which requires a `image/*` content type.
 */
export const prescriptionUploadedSchema = z.object({
  ...eventBase,
  imageKey: z.string().min(1).max(1024),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
});
