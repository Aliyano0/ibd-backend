import multer from 'multer';
import { BadRequestError } from '@utils/errors.js';
import type { Request } from 'express';

/**
 * Multer middleware for handling file uploads
 */

// Configure multer to store files in memory
const storage = multer.memoryStorage();

// File filter to accept only images
const fileFilter = (
  _req: Request,
  file: Express.Multer.File,
  cb: multer.FileFilterCallback,
): void => {
  const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(
      new BadRequestError(
        'Invalid file type. Only JPEG, PNG, and WebP images are allowed',
      ),
    );
  }
};

// Configure multer
const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB
    files: 5, // Max 5 files per request
  },
});

// Payment receipts (Spec 023): images + PDF, 5MB max, single file
// Magic-byte validation happens in the payment controller after this middleware.
const receiptFileFilter = (
  _req: Request,
  file: Express.Multer.File,
  cb: multer.FileFilterCallback,
): void => {
  const allowedReceiptTypes = [
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'application/pdf',
  ];

  if (allowedReceiptTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(
      new BadRequestError(
        'Invalid file type. Only JPEG, PNG, WebP images or PDF are allowed',
      ),
    );
  }
};

const receiptUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: receiptFileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB
    files: 1,
  },
});

/**
 * Middleware to upload a single product image
 */
export const uploadSingleImage = upload.single('image');

/**
 * Middleware to upload multiple product images
 */
export const uploadMultipleImages = upload.array('images', 5);

/**
 * Middleware to upload a payment receipt (bank transfer, Spec 023)
 */
export const uploadReceipt = receiptUpload.single('receipt');

/**
 * Error handler for multer errors
 */
export const handleUploadError = (error: Error): void => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      // Receipt uploads have a tighter limit than product images — report the right one
      throw new BadRequestError(
        error.field === 'receipt'
          ? 'File size exceeds 5MB limit'
          : 'File size exceeds 10MB limit',
      );
    } else if (error.code === 'LIMIT_FILE_COUNT') {
      throw new BadRequestError('Maximum 5 files allowed');
    } else if (error.code === 'LIMIT_UNEXPECTED_FILE') {
      throw new BadRequestError(`Unexpected field: ${error.field}`);
    }
  }
  throw error;
};
