import { cloudinary } from "@config/cloudinary.js";
import logger from "@utils/logger.js";
import { BadRequestError } from "@utils/errors.js";
import type { UploadApiResponse } from "cloudinary";

/**
 * Upload service for handling file uploads to Cloudinary
 */

interface UploadResult {
  url: string;
  publicId: string;
  width: number;
  height: number;
  format: string;
  altText?: string;
  moderationPassed?: boolean;
}

export class UploadService {
  /**
   * Upload a single image to Cloudinary
   */
  static async uploadImage(
    file: Express.Multer.File,
    folder: string = "products",
    /** Adds the default alt text and moderation result that product and variant pictures are saved with. */
    withImageDefaults: boolean = true,
    /** Longest side kept, in pixels. Product photos are 1200; a wide campaign hero needs more. */
    maxDimension: number = 1200,
  ): Promise<UploadResult> {
    try {
      // Validate file type
      const allowedTypes = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
      if (!allowedTypes.includes(file.mimetype)) {
        throw new BadRequestError("Invalid file type. Only JPEG, PNG, and WebP are allowed");
      }

      // Validate file size (max 10MB)
      const maxSize = 10 * 1024 * 1024; // 10MB
      if (file.size > maxSize) {
        throw new BadRequestError("File size exceeds 10MB limit");
      }

      // Upload to Cloudinary
      const result: UploadApiResponse = await new Promise((resolve, reject) => {
        cloudinary.uploader
          .upload_stream(
            {
              folder: `ibd/${folder}`,
              resource_type: "image",
              transformation: [
                { width: maxDimension, height: maxDimension, crop: "limit" },
                { quality: "auto" },
                { fetch_format: "auto" },
              ],
            },
            (error, result) => {
              if (error) reject(new Error(error.message, { cause: error }));
              else resolve(result as UploadApiResponse);
            },
          )
          .end(file.buffer);
      });

      logger.info(`Image uploaded to Cloudinary: ${result.public_id}`);

      const uploadResult: UploadResult = {
        url: result.secure_url,
        publicId: result.public_id,
        width: result.width,
        height: result.height,
        format: result.format,
      };

      if (withImageDefaults) {
        uploadResult.altText = "Product image";
        uploadResult.moderationPassed = true;
      }

      return uploadResult;
    } catch (error) {
      logger.error("Error uploading image to Cloudinary:", error);
      if (error instanceof BadRequestError) {
        throw error;
      }
      throw new Error("Failed to upload image", { cause: error });
    }
  }

  /**
   * Upload multiple images to Cloudinary
   */
  static async uploadMultipleImages(
    files: Express.Multer.File[],
    folder: string = "products",
  ): Promise<UploadResult[]> {
    try {
      // Validate max number of images (5 per PRD)
      if (files.length > 5) {
        throw new BadRequestError("Maximum 5 images allowed per product");
      }

      const uploadPromises = files.map((file) => this.uploadImage(file, folder));
      return await Promise.all(uploadPromises);
    } catch (error) {
      logger.error("Error uploading multiple images:", error);
      throw error;
    }
  }

  /**
   * Delete an image from Cloudinary
   */
  static async deleteImage(publicId: string): Promise<void> {
    try {
      await cloudinary.uploader.destroy(publicId);
      logger.info(`Image deleted from Cloudinary: ${publicId}`);
    } catch (error) {
      logger.error("Error deleting image from Cloudinary:", error);
      throw new Error("Failed to delete image", { cause: error });
    }
  }

  /**
   * Delete multiple images from Cloudinary
   */
  static async deleteMultipleImages(publicIds: string[]): Promise<void> {
    try {
      const deletePromises = publicIds.map((publicId) => this.deleteImage(publicId));
      await Promise.all(deletePromises);
    } catch (error) {
      logger.error("Error deleting multiple images:", error);
      throw error;
    }
  }
}
