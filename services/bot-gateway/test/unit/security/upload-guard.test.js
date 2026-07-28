import { describe, expect, it } from 'vitest';
import { MAX_FILE_SIZE_BYTES, isMimeTypeAllowed, isSizeAllowed, sniffFileType } from '../../../src/security/upload-guard.js';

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

describe('sniffFileType', () => {
  it('identifies a real JPEG', async () => {
    expect(await sniffFileType(JPEG_MAGIC_BYTES)).toEqual(expect.objectContaining({ mime: 'image/jpeg', ext: 'jpg' }));
  });

  it('identifies a real PNG', async () => {
    expect(await sniffFileType(PNG_1X1)).toEqual(expect.objectContaining({ mime: 'image/png', ext: 'png' }));
  });

  it('returns undefined for content it cannot identify', async () => {
    expect(await sniffFileType(Buffer.from('not a real file'))).toBeUndefined();
  });
});

describe('isMimeTypeAllowed', () => {
  it('allows a real JPEG', async () => {
    expect(isMimeTypeAllowed(await sniffFileType(JPEG_MAGIC_BYTES))).toBe(true);
  });

  it('allows a real PNG', async () => {
    expect(isMimeTypeAllowed(await sniffFileType(PNG_1X1))).toBe(true);
  });

  it('rejects content that is not an allowed image type, regardless of filename claims', async () => {
    expect(isMimeTypeAllowed(await sniffFileType(PDF_MAGIC_BYTES))).toBe(false);
  });

  it('rejects an undefined (unidentifiable) file type', () => {
    expect(isMimeTypeAllowed(undefined)).toBe(false);
  });
});
