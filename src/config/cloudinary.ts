import { v2 as cloudinary } from 'cloudinary';
import logger from '@utils/logger.js';

/**
 * Cloudinary configuration for image uploads
 */

// Configure Cloudinary
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME || '',
  api_key: process.env.CLOUDINARY_API_KEY || '',
  api_secret: process.env.CLOUDINARY_API_SECRET || '',
  secure: true,
});

// Verify Cloudinary configuration
const verifyCloudinaryConfig = (): void => {
  const { cloud_name, api_key, api_secret } = cloudinary.config();

  if (!cloud_name || !api_key || !api_secret) {
    logger.warn('Cloudinary configuration is incomplete');
  } else {
    logger.info('Cloudinary configured successfully');
  }
};

verifyCloudinaryConfig();

export { cloudinary };
