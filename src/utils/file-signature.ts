import { BadRequestError } from '@utils/errors.js';

/**
 * Magic-byte file signature validation (Spec 023).
 *
 * Client-declared MIME types are untrusted; verify the actual bytes match the
 * declared type before sending the file to Cloudinary.
 */

interface Signature {
  mimetype: string;
  /** Byte offsets where the signature starts */
  offset: number;
  bytes: number[];
  /** Optional additional check at a second offset (WebP) */
  alt?: { offset: number; bytes: number[] };
}

const SIGNATURES: Signature[] = [
  { mimetype: 'image/jpeg', offset: 0, bytes: [0xff, 0xd8, 0xff] },
  { mimetype: 'image/jpg', offset: 0, bytes: [0xff, 0xd8, 0xff] },
  { mimetype: 'image/png', offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  // RIFF....WEBP — container header at 0, format tag at 8
  {
    mimetype: 'image/webp',
    offset: 0,
    bytes: [0x52, 0x49, 0x46, 0x46],
    alt: { offset: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
  },
  { mimetype: 'application/pdf', offset: 0, bytes: [0x25, 0x50, 0x44, 0x46] }, // %PDF
];

const matches = (buffer: Buffer, offset: number, expected: number[]): boolean => {
  if (buffer.length < offset + expected.length) {
    return false;
  }
  return expected.every((byte, i) => buffer[offset + i] === byte);
};

/**
 * Validate that a file buffer's magic bytes match its declared MIME type.
 * Throws BadRequestError on mismatch; returns silently on success.
 */
export const validateFileSignature = (buffer: Buffer, mimetype: string): void => {
  const signature = SIGNATURES.find((s) => s.mimetype === mimetype);

  if (!signature) {
    throw new BadRequestError('Unsupported file type');
  }

  if (!matches(buffer, signature.offset, signature.bytes)) {
    throw new BadRequestError('File content does not match its type — upload rejected');
  }

  if (signature.alt && !matches(buffer, signature.alt.offset, signature.alt.bytes)) {
    throw new BadRequestError('File content does not match its type — upload rejected');
  }
};

/** True when the declared mimetype is one we accept for receipts. */
export const isAllowedReceiptMimetype = (mimetype: string): boolean =>
  SIGNATURES.some((s) => s.mimetype === mimetype);
