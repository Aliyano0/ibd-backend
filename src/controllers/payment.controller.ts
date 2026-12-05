import type { Request, Response, NextFunction } from "express";
import type { UploadApiResponse } from "cloudinary";
import { prisma } from "@config/database.js";
import { cloudinary } from "@config/cloudinary.js";
import { BadRequestError, NotFoundError, ForbiddenError } from "@utils/errors.js";
import { sendSuccess, sendCreated } from "@utils/response.js";
import logger from "@utils/logger.js";
import { describeError } from "@utils/describe-error.js";
import { getStringParam } from "@utils/request.js";
import { validateFileSignature } from "@utils/file-signature.js";
import { signReceiptToken, verifyReceiptToken } from "@services/receipt-token.service.js";
import { getSignedReceiptUrl } from "@services/receipt-url.service.js";
import {
  getPendingVerifications,
  verifyPayment,
  getVerificationHistory,
  notifyAdminOfReUpload,
} from "@services/payment.service.js";
import type { ReUploadReceiptData, VerifyPaymentData } from "@validators/payment.validator.js";
import {
  pendingVerificationQuerySchema,
  verificationHistoryQuerySchema,
} from "@validators/payment.validator.js";
import { ipForLog } from "@utils/ip-for-log.js";

/** Upload a buffer to Cloudinary via stream (codebase convention from upload.service) */
const uploadBuffer = (
  buffer: Buffer,
  options: Record<string, unknown>,
): Promise<UploadApiResponse> =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options as never, (error, result) => {
      if (error) reject(new Error(error.message, { cause: error }));
      else resolve(result as UploadApiResponse);
    });
    stream.end(buffer);
  });

// ============================================
// PAYMENT CONTROLLER (Spec 023 — Bank Transfer)
// ============================================

/**
 * Get bank/wallet account details shown to customers at checkout.
 * Public endpoint — values come from env config, never hardcoded.
 */
export const getBankDetails = (_req: Request, res: Response, next: NextFunction): void => {
  try {
    const bank = {
      name: process.env.BANK_NAME || "",
      title: process.env.BANK_ACCOUNT_NAME || "",
      accountNumber: process.env.BANK_ACCOUNT_NUMBER || "",
      branch: process.env.BANK_BRANCH || "",
    };

    const wallets = {
      easypaisa: process.env.EASYPAISA_NUMBER || "",
      jazzcash: process.env.JAZZCASH_NUMBER || "",
      nayapay: process.env.NAYAPAY_NUMBER || "",
    };

    const hasAnyWallet = Object.values(wallets).some((v) => v !== "");

    if (!bank.accountNumber && !hasAnyWallet) {
      logger.warn(
        "[BankDetails] No payment accounts configured — check BANK_* and wallet env vars",
      );
    }

    sendSuccess(res, { bank, wallets });
  } catch (error) {
    next(error);
  }
};

/**
 * Pre-upload a payment receipt BEFORE order placement.
 * Returns a signed receiptToken that the checkout must send with the order.
 */
export const preUploadReceipt = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // Honeypot — silently reject bots (existing convention)
    if ((req.body as { _honeypot?: unknown })._honeypot) {
      logger.warn("[Security] Honeypot triggered on receipt upload", {
        ip: ipForLog(req.ip),
        userAgent: req.get("user-agent"),
      });
      res.status(400).json({ success: false, message: "Invalid submission" });
      return;
    }

    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestError("Receipt file is required");
    }

    // Magic-byte validation — client-declared MIME is untrusted
    validateFileSignature(file.buffer, file.mimetype);

    const folder = process.env.CLOUDINARY_RECEIPTS_FOLDER || "payment-receipts";
    const extension = file.mimetype === "application/pdf" ? "pdf" : file.mimetype.split("/")[1];

    const result = await uploadBuffer(file.buffer, {
      folder: `${folder}/tmp`,
      resource_type: "auto",
      type: "authenticated", // private asset — requires signed URL to view
      unique_filename: true,
      format: extension,
    });

    const receiptToken = signReceiptToken(result.public_id);

    logger.info("[ReceiptUpload] Receipt pre-uploaded", {
      publicId: result.public_id,
      mimetype: file.mimetype,
      size: file.size,
      ip: ipForLog(req.ip),
    });

    sendCreated(
      res,
      {
        receiptToken,
        fileType: file.mimetype,
        // Cleanup job deletes unclaimed tmp receipts after 24h
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      },
      "Receipt uploaded",
    );
  } catch (error) {
    logger.error("[ReceiptUpload] Pre-upload failed", { error: describeError(error) });
    next(error);
  }
};

/**
 * Re-upload a receipt for an existing order (after payment rejection).
 * Ownership: JWT user matches order.userId, OR guestEmail matches order.guestEmail.
 */
export const reUploadReceipt = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, "order ID");
    const data = req.body as ReUploadReceiptData;

    // Honeypot
    const honeypotValue: string | undefined = data._honeypot;
    if (honeypotValue) {
      logger.warn("[Security] Honeypot triggered on receipt re-upload", { ip: ipForLog(req.ip) });
      res.status(400).json({ success: false, message: "Invalid submission" });
      return;
    }

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { payment: true },
    });

    if (!order) {
      throw new NotFoundError("Order not found");
    }

    // Ownership check — authenticated user or matching guest email
    const authUserId = req.user?.id;
    if (authUserId) {
      if (order.userId !== authUserId) {
        throw new ForbiddenError("You do not have access to this order");
      }
    } else {
      const guestEmail: string | undefined = data.guestEmail;
      if (!guestEmail || guestEmail.toLowerCase() !== (order.guestEmail ?? "").toLowerCase()) {
        throw new ForbiddenError("Guest email does not match this order");
      }
    }

    if (order.paymentMethod !== "BANK_TRANSFER") {
      throw new BadRequestError("This order was not paid via bank transfer");
    }

    // The storefront shows no upload button for these; this refuses the request itself (spec 054 §4.4)
    if (order.source === "MANUAL") {
      throw new BadRequestError(
        "This order was taken by our team. Please contact us about its payment.",
      );
    }

    if (order.status !== "PAYMENT_REJECTED" && order.status !== "PENDING") {
      throw new BadRequestError(
        "Receipts can only be re-uploaded for rejected or pending payment orders",
      );
    }

    if (!order.payment) {
      throw new NotFoundError("Payment record not found for this order");
    }

    // Verify new token + asset exists
    const newPublicId = verifyReceiptToken(data.receiptToken);
    try {
      const asset = (await cloudinary.api.resource(newPublicId, { type: "authenticated" })) as
        { public_id?: string } | undefined;
      if (!asset?.public_id) {
        throw new Error("missing");
      }
    } catch {
      throw new BadRequestError("Receipt token invalid or expired — please re-upload your receipt");
    }

    const oldPublicId = order.payment.receiptPublicId;

    // Swap in a single transaction: payment points at new receipt, order re-enters pending queue
    await prisma.$transaction([
      prisma.payment.update({
        where: { orderId: order.id },
        data: {
          receiptPublicId: newPublicId,
          rejectedReason: null,
          paymentStatus: "PENDING",
        },
      }),
      prisma.order.update({
        where: { id: order.id },
        data: { status: "PENDING", paymentStatus: "PENDING" },
      }),
    ]);

    // Move receipt into the order's folder + destroy the old asset (best-effort)
    try {
      const finalPublicId = `payment-receipts/${order.id}/receipt-${Date.now()}`;
      await cloudinary.uploader.rename(newPublicId, finalPublicId, {
        type: "authenticated",
        invalidate: true,
      });
      await prisma.payment.update({
        where: { orderId: order.id },
        data: { receiptPublicId: finalPublicId },
      });
    } catch (renameError) {
      logger.warn("[ReceiptReUpload] Rename failed — receipt stays in tmp/", {
        orderId: order.id,
        error: renameError,
      });
    }

    if (oldPublicId && oldPublicId !== newPublicId) {
      try {
        await cloudinary.uploader.destroy(oldPublicId, { type: "authenticated" });
      } catch (destroyError) {
        logger.warn("[ReceiptReUpload] Old receipt destroy failed", {
          orderId: order.id,
          oldPublicId,
          error: describeError(destroyError),
        });
      }
    }

    // Notify admin that a previously rejected order has a new receipt
    try {
      await notifyAdminOfReUpload(order.id);
    } catch (emailError) {
      logger.error(
        `Failed to send admin re-upload notification for order ${order.id}:`,
        emailError,
      );
    }

    logger.info("[ReceiptReUpload] Receipt re-uploaded", {
      orderId: order.id,
      oldPublicId,
      newPublicId,
      isGuest: !authUserId,
    });

    sendSuccess(
      res,
      { orderId: order.id, status: "PENDING" },
      "Receipt uploaded — order is back in the verification queue",
    );
  } catch (error) {
    next(error);
  }
};

/**
 * Get a short-TTL signed URL for the customer's own receipt (thumbnail/preview).
 * Ownership: JWT user or guest email + order number.
 */
export const getReceiptThumbnail = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, "order ID");
    const guestEmail: string | null =
      typeof req.query.guestEmail === "string" ? req.query.guestEmail : null;

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { payment: true },
    });

    if (!order) {
      throw new NotFoundError("Order not found");
    }

    const authUserId = req.user?.id;
    if (authUserId) {
      if (order.userId !== authUserId) {
        throw new ForbiddenError("You do not have access to this order");
      }
    } else if (!guestEmail || guestEmail.toLowerCase() !== (order.guestEmail ?? "").toLowerCase()) {
      throw new ForbiddenError("Guest email does not match this order");
    }

    if (!order.payment?.receiptPublicId) {
      throw new NotFoundError("No receipt uploaded for this order");
    }

    const publicId = order.payment.receiptPublicId;
    const resourceType = publicId.toLowerCase().endsWith(".pdf") ? "raw" : "image";
    const receiptUrl = getSignedReceiptUrl(publicId, resourceType, 300); // 5 min TTL

    sendSuccess(res, {
      receiptUrl,
      resourceType,
      accountUsed: order.payment.accountUsed,
      uploadedAt: order.payment.createdAt,
    });
  } catch (error) {
    next(error);
  }
};

// ============================================
// ADMIN VERIFICATION CONTROLLERS
// ============================================

export const getPendingVerificationOrders = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // Parse (don't trust the middleware-validated raw query — coerce + apply defaults)
    const query = pendingVerificationQuerySchema.parse(req.query);
    const result = await getPendingVerifications(query);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

export const verifyPaymentController = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, "order ID");
    const data = req.body as VerifyPaymentData;
    const adminId = req.user!.id;
    const result = await verifyPayment(orderId, data, adminId);
    sendSuccess(res, result, "Payment verification completed");
  } catch (error) {
    next(error);
  }
};

export const getVerificationHistoryController = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // Parse (coerce + apply defaults) rather than trusting raw query strings
    const query = verificationHistoryQuerySchema.parse(req.query);
    const result = await getVerificationHistory(query);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};
