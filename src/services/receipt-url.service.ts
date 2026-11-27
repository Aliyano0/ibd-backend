import { v2 as cloudinary } from "cloudinary";
import logger from "@utils/logger.js";

/**
 * Signed Cloudinary delivery URLs for payment receipts (Spec 023).
 *
 * Receipts are uploaded as `type: 'authenticated'` assets — they cannot be
 * fetched through plain secure URLs. Every view goes through this service,
 * which signs the URL server-side with the Cloudinary API secret and an
 * expiry. The DB stores only public IDs; a DB leak yields nothing viewable.
 */

/** Signed delivery URL for an authenticated receipt asset. */
export const getSignedReceiptUrl = (
  publicId: string,
  resourceType: "image" | "raw",
  ttlSeconds: number = 3600,
): string => {
  const url = cloudinary.url(publicId, {
    type: "authenticated",
    resource_type: resourceType,
    sign_url: true,
    secure: true,
    expires_at: Math.floor(Date.now() / 1000) + ttlSeconds,
  });

  if (!url) {
    logger.error("Failed to generate signed receipt URL", { publicId });
  }

  return url;
};

/** Signed download URL (attachment disposition) — used to attach receipts to emails. */
export const getSignedReceiptDownloadUrl = (
  publicId: string,
  resourceType: "image" | "raw",
  ttlSeconds: number = 3600,
): string =>
  cloudinary.url(publicId, {
    type: "authenticated",
    resource_type: resourceType,
    sign_url: true,
    secure: true,
    attachment: true,
    expires_at: Math.floor(Date.now() / 1000) + ttlSeconds,
  });

/** Determine Cloudinary resource type from the file's extension/mime. */
export const getResourceType = (mimetype: string): "image" | "raw" => {
  // Cloudinary treats PDFs (and other non-media documents) as 'image' resources
  // when uploaded with resource_type: 'auto' and image-derived handling; anything
  // we cannot classify falls back to 'raw' to force a download disposition.
  if (mimetype.startsWith("image/")) {
    return "image";
  }
  return "raw";
};
