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

/**
 * Middleware to upload a single product image
 */
export const uploadSingleImage = upload.single('image');

/**
 * Middleware to upload multiple product images
 */
export const uploadMultipleImages = upload.array('images', 5);

/**
 * Error handler for multer errors
 */
export const handleUploadError = (error: Error): void => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      throw new BadRequestError('File size exceeds 10MB limit');
    } else if (error.code === 'LIMIT_FILE_COUNT') {
      throw new BadRequestError('Maximum 5 files allowed');
    } else if (error.code === 'LIMIT_UNEXPECTED_FILE') {
      throw new BadRequestError(`Unexpected field: ${error.field}`);
    }
  }
  throw error;
};
