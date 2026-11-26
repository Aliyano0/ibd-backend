import crypto from "node:crypto";
import { prisma } from "@config/database.js";
import logger from "@utils/logger.js";
import { sendAdminInquiryNotification } from "@services/email.service.js";
import type { CreateInquiryInput } from "@validators/inquiry.validator.js";

/**
 * Bulk-order / school-list inquiries (spec 045).
 *
 * Two rules shape this file:
 *  - A bot must not learn it was caught, so a tripped honeypot returns the same success shape
 *    as a real submission — and stores nothing.
 *  - The shop owner's email is a convenience, not a dependency: if it fails, the inquiry is
 *    already saved and the customer still gets a success response.
 */

// IP_HASH_SECRET keys every IP hash (spec 051); the older fallbacks keep a machine without it working.
const IP_SALT =
  process.env.IP_HASH_SECRET ||
  process.env.INQUIRY_IP_SALT ||
  process.env.JWT_SECRET ||
  "ibd-inquiry";

/** Salted one-way hash so abuse can be spotted without keeping the visitor's address. */
const hashIp = (ip?: string): string | null =>
  ip ? crypto.createHash("sha256").update(`${IP_SALT}:${ip}`).digest("hex").slice(0, 32) : null;

export const createInquiry = async (
  input: CreateInquiryInput,
  ip?: string,
): Promise<{ id: string }> => {
  if (input.website) {
    // Deliberately logs no customer data — only that the trap was sprung.
    logger.warn("Inquiry honeypot tripped; submission discarded");
    return { id: crypto.randomUUID() };
  }

  const inquiry = await prisma.inquiry.create({
    data: {
      type: input.type,
      name: input.name,
      phone: input.phone,
      email: input.email ?? null,
      message: input.message,
      quantity: input.quantity || null,
      deliveryArea: input.deliveryArea || null,
      source: input.source ?? null,
      ipHash: hashIp(ip),
    },
  });

  try {
    await sendAdminInquiryNotification(inquiry);
  } catch (error) {
    // The record is saved; losing the email must not fail the customer's request.
    logger.error("Inquiry saved but the owner notification failed", {
      inquiryId: inquiry.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return { id: inquiry.id };
};
