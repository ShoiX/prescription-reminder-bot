import { Readable } from 'node:stream';
import { buffer as toBuffer } from 'node:stream/consumers';
import ExifTransformer from 'exif-be-gone';

/**
 * Strips EXIF/metadata from a JPEG buffer without re-encoding the image.
 * @param {Buffer} imageBuffer - the original image bytes.
 * @returns {Promise<Buffer>} the same image with EXIF metadata removed.
 */
export async function stripExif(imageBuffer) {
  const output = Readable.from(imageBuffer).pipe(new ExifTransformer());
  return toBuffer(output);
}
