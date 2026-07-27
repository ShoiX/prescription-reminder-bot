import { describe, expect, it } from 'vitest';
import { stripExif } from '../../../src/image/strip-exif.js';

function jpegSegment(marker, content) {
  const length = Buffer.alloc(2);
  length.writeUInt16BE(content.length + 2, 0);
  return Buffer.concat([Buffer.from([0xff, marker]), length, content]);
}

describe('stripExif', () => {
  it('removes the EXIF (APP1) segment while leaving other segments intact', async () => {
    const exifSegment = jpegSegment(
      0xe1,
      Buffer.concat([Buffer.from('Exif\0\0'), Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00])]),
    );
    const commentSegment = jpegSegment(0xfe, Buffer.from('hello'));
    const original = Buffer.concat([
      Buffer.from([0xff, 0xd8]), // SOI
      exifSegment,
      commentSegment,
      Buffer.from([0xff, 0xd9]), // EOI
    ]);

    const stripped = await stripExif(original);

    expect(stripped.includes('Exif\0\0')).toBe(false);
    expect(stripped.includes('hello')).toBe(true);
  });
});
