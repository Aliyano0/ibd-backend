/**
 * Receipt re-upload (spec 023) is refused for an order the shop took itself: there is no customer receipt to replace
 * (spec 054 §4.4, spec 062 §10). A website order passes that check and goes on to the new receipt.
 */

import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import type { Request, Response } from "express";

const findUnique = jest.fn<(args: unknown) => Promise<unknown>>();
const verifyReceiptToken = jest.fn<(token: string) => string>();

jest.unstable_mockModule("@config/database.js", () => ({
  prisma: { order: { findUnique: (a: unknown) => findUnique(a) } },
}));
jest.unstable_mockModule("@config/cloudinary.js", () => ({ cloudinary: {} }));
jest.unstable_mockModule("@utils/logger.js", () => ({
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.unstable_mockModule("@services/payment.service.js", () => ({
  getPendingVerifications: jest.fn(),
  verifyPayment: jest.fn(),
  getVerificationHistory: jest.fn(),
  notifyAdminOfReUpload: jest.fn(),
}));
jest.unstable_mockModule("@services/receipt-token.service.js", () => ({
  signReceiptToken: jest.fn(),
  verifyReceiptToken,
}));
jest.unstable_mockModule("@services/receipt-url.service.js", () => ({
  getSignedReceiptUrl: jest.fn(),
}));

const { reUploadReceipt } = await import("@controllers/payment.controller.js");

const order = {
  id: "ord_1",
  userId: null,
  guestEmail: "sana@example.com",
  paymentMethod: "BANK_TRANSFER",
  status: "PAYMENT_REJECTED",
  payment: { id: "pay_1", receiptPublicId: null },
};

async function upload(source: "WEB" | "MANUAL"): Promise<Error> {
  findUnique.mockResolvedValueOnce({ ...order, source });
  const request = {
    params: { orderId: order.id },
    body: { guestEmail: order.guestEmail, receiptToken: "token" },
  } as unknown as Request;
  return new Promise((resolve) => {
    void reUploadReceipt(request, {} as Response, (error) => resolve(error as Error));
  });
}

describe("receipt re-upload", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Stops a website order right after the check under test
    verifyReceiptToken.mockImplementation(() => {
      throw new Error("reached the new receipt");
    });
  });

  it("refuses an order taken by the shop, before looking at the file", async () => {
    const error = await upload("MANUAL");
    expect(error.message).toContain("taken by our team");
    expect(verifyReceiptToken).not.toHaveBeenCalled();
  });

  it("lets a website order through", async () => {
    expect((await upload("WEB")).message).toBe("reached the new receipt");
  });
});
