import { describe, expect, it } from 'vitest';
import { MAX_FILE_SIZE_BYTES, isMimeTypeAllowed, isSizeAllowed } from '../../../src/security/upload-guard.js';

const JPEG_MAGIC_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
// A real (if tiny) 1x1 transparent PNG — file-type needs more than just the
// 8-byte signature to positively identify PNG, so a full minimal valid file
// is used here rather than a hand-rolled magic-byte prefix.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const PDF_MAGIC_BYTES = Buffer.from('%PDF-1.4');

describe('isSizeAllowed', () => {
  it('allows sizes at or under the max', () => {
    expect(isSizeAllowed(MAX_FILE_SIZE_BYTES)).toBe(true);
    expect(isSizeAllowed(1024)).toBe(true);
  });

  it('rejects sizes over the max', () => {
    expect(isSizeAllowed(MAX_FILE_SIZE_BYTES + 1)).toBe(false);
  });
});

describe('isMimeTypeAllowed', () => {
  it('allows a real JPEG', async () => {
    expect(await isMimeTypeAllowed(JPEG_MAGIC_BYTES)).toBe(true);
  });

  it('allows a real PNG', async () => {
    expect(await isMimeTypeAllowed(PNG_1X1)).toBe(true);
  });

  it('rejects content that is not an allowed image type, regardless of filename claims', async () => {
    expect(await isMimeTypeAllowed(PDF_MAGIC_BYTES)).toBe(false);
  });

  it('rejects content file-type cannot identify', async () => {
    expect(await isMimeTypeAllowed(Buffer.from('not a real file'))).toBe(false);
  });
});
