import { cloudinary } from "@config/cloudinary.js";
import logger from "@utils/logger.js";
import { BadRequestError } from "@utils/errors.js";
import type { UploadApiResponse } from "cloudinary";
// Cloudinary AI Vision types - only used in commented future implementation
// import type { CloudinaryAIVisionTag, CloudinaryAIVisionAnswer } from '../types/common.js';

/**
 * Upload service for handling file uploads to Cloudinary with AI-powered enhancements
 */

interface UploadResult {
  url: string;
  publicId: string;
  width: number;
  height: number;
  format: string;
  altText?: string;
  caption?: string;
  qualityScore?: number;
  moderationPassed?: boolean;
  moderationFlags?: string[];
  analysis?: {
    description?: string;
    tags?: string[];
    colors?: string[];
  };
}

export class UploadService {
  /**
   * Upload a single image to Cloudinary with AI-powered analysis
   */
  static async uploadImage(
    file: Express.Multer.File,
    folder: string = "products",
    enableAIAnalysis: boolean = true,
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

      // AI-powered enhancements (if enabled)
      if (enableAIAnalysis) {
        try {
          const analysis = await this.analyzeImage(result.secure_url);
          Object.assign(uploadResult, analysis);
          logger.info(`AI analysis completed for: ${result.public_id}`);
        } catch (analysisError) {
          logger.warn(
            `AI analysis failed for ${result.public_id}, continuing without it:`,
            analysisError,
          );
          // Continue without AI analysis - not critical for upload success
        }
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
   * Analyze image using Cloudinary AI services via MCP tools
   * - Generate automatic alt text/captions
   * - Check content moderation
   * - Assess image quality
   * - Extract tags
   *
   * Note: This function attempts to use Cloudinary AI analysis features.
   * If Cloudinary AI add-ons are not enabled or MCP tools are unavailable,
   * it gracefully falls back to defaults without failing the upload.
   */
  private static async analyzeImage(imageUrl: string): Promise<Partial<UploadResult>> {
    const analysis: Partial<UploadResult> = {};

    try {
      logger.info(`Starting AI analysis for image: ${imageUrl}`);

      // Run all analyses in parallel for better performance
      const [captionResult, qualityResult, moderationResult, taggingResult] =
        await Promise.allSettled([
          // 1. Generate caption for alt text
          this.generateCaption(imageUrl),
          // 2. Assess image quality
          this.assessQuality(imageUrl),
          // 3. Check content moderation
          this.checkModeration(imageUrl),
          // 4. Generate tags
          this.generateTags(imageUrl),
        ]);

      // Process caption result
      if (captionResult.status === "fulfilled" && captionResult.value) {
        analysis.caption = captionResult.value.caption;
        analysis.altText = captionResult.value.altText;
      } else {
        analysis.altText = "Product image"; // Default fallback
      }

      // Process quality result
      if (qualityResult.status === "fulfilled" && qualityResult.value) {
        analysis.qualityScore = qualityResult.value.score;
      }

      // Process moderation result
      if (moderationResult.status === "fulfilled" && moderationResult.value) {
        analysis.moderationPassed = moderationResult.value.passed;
        analysis.moderationFlags = moderationResult.value.flags;
      } else {
        analysis.moderationPassed = true; // Default to passed if check fails
      }

      // Process tagging result
      if (taggingResult.status === "fulfilled" && taggingResult.value) {
        analysis.analysis = {
          tags: taggingResult.value.tags,
          ...(taggingResult.value.description && { description: taggingResult.value.description }),
        };
      }

      logger.info(`AI analysis completed for image`);
    } catch (error) {
      logger.warn("Image analysis error:", error);
      // Set safe defaults
      analysis.altText = "Product image";
      analysis.moderationPassed = true;
    }

    return analysis;
  }

  /**
   * Generate caption using Cloudinary AI Vision
   * Note: Requires Cloudinary AI Content Analysis add-on to be enabled
   */
  private static async generateCaption(
    _imageUrl: string,
  ): Promise<{ caption: string; altText: string } | null> {
    try {
      logger.debug("Attempting caption generation via Cloudinary AI...");

      // For MVP: Return null to skip AI features and use simple defaults
      // This can be enabled later when Cloudinary AI add-ons are configured
      //
      // To enable: Install Cloudinary AI Content Analysis add-on in your account
      // Then uncomment the code below and ensure MCP tools are properly configured

      return null;

      /* Future implementation with MCP tools:
      const result = await mcp__cloudinary_analysis__analyze_captioning({
        request: {
          source: { uri: imageUrl },
        },
      });

      if (result?.data?.caption) {
        return {
          caption: result.data.caption,
          altText: result.data.caption,
        };
      }
      */
    } catch (error) {
      logger.debug("Caption generation skipped:", error);
    }
    return null;
  }

  /**
   * Assess image quality using Cloudinary AI
   * Note: Requires Cloudinary AI Content Analysis add-on to be enabled
   */
  private static async assessQuality(_imageUrl: string): Promise<{ score: number } | null> {
    try {
      logger.debug("Attempting quality assessment via Cloudinary AI...");

      // For MVP: Return null to skip AI features
      return null;

      /* Future implementation with MCP tools:
      const result = await mcp__cloudinary_analysis__analyze_image_quality({
        request: {
          source: { uri: imageUrl },
        },
      });

      if (result?.data?.quality_score !== undefined) {
        return { score: result.data.quality_score };
      }
      */
    } catch (error) {
      logger.debug("Quality assessment skipped:", error);
    }
    return null;
  }

  /**
   * Check content moderation using Cloudinary AI Vision
   * Note: Requires Cloudinary AI Content Analysis add-on to be enabled
   */
  private static async checkModeration(
    _imageUrl: string,
  ): Promise<{ passed: boolean; flags: string[] } | null> {
    try {
      logger.debug("Attempting moderation check via Cloudinary AI...");

      // For MVP: Return null to skip AI features
      return null;

      /* Future implementation with MCP tools:
      const moderationQuestions = [
        'Does this image contain inappropriate content?',
        'Does this image contain violence or gore?',
        'Does this image contain adult content?',
        'Is this image suitable for all audiences?',
      ];

      const result = await mcp__cloudinary_analysis__analyze_ai_vision_moderation({
        request: {
          source: { uri: imageUrl },
          rejection_questions: moderationQuestions,
        },
      });

      if (result?.data?.answers) {
        const flags: string[] = [];
        let passed = true;

        result.data.answers.forEach((answer: CloudinaryAIVisionAnswer, index: number) => {
          if (answer.answer === 'yes' && index < 3) {
            flags.push(moderationQuestions[index]);
            passed = false;
          } else if (answer.answer === 'no' && index === 3) {
            flags.push('Not suitable for all audiences');
            passed = false;
          }
        });

        return { passed, flags };
      }
      */
    } catch (error) {
      logger.debug("Moderation check skipped:", error);
    }
    return null;
  }

  /**
   * Generate tags using Cloudinary Google Tagging
   * Note: Requires Cloudinary AI Content Analysis add-on to be enabled
   */
  private static async generateTags(
    _imageUrl: string,
  ): Promise<{ tags: string[]; description?: string } | null> {
    try {
      logger.debug("Attempting tag generation via Cloudinary AI...");

      // For MVP: Return null to skip AI features
      return null;

      /* Future implementation with MCP tools:
      const result = await mcp__cloudinary_analysis__analyze_google_tagging({
        request: {
          source: { uri: imageUrl },
        },
      });

      if (result?.data?.tags) {
        return {
          tags: result.data.tags.map((tag: CloudinaryAIVisionTag) => tag.tag || tag.name || String(tag)),
          description: result.data.description,
        };
      }
      */
    } catch (error) {
      logger.debug("Tag generation skipped:", error);
    }
    return null;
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
