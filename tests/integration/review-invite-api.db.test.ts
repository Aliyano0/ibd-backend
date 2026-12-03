/**
 * Spec 056 §6 — signed-out invite lookup and review submission against local `ibd_test`.
 */
import { beforeAll, afterAll, jest, expect, it } from "@jest/globals";
import { randomBytes } from "node:crypto";
import DatabaseClient, { prisma } from "@config/database.js";
import {
  hashInviteToken,
  lookupReviewInvite,
  submitInviteReview,
} from "@services/review-invite.service.js";
import { getProductReviews } from "@services/review.service.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";

jest.setTimeout(120_000);
announceSkippedDbSuite("review-invite-api.db");

describeDb("Public review invite API (spec 056 §6)", () => {
  const runId = `ra${Date.now().toString(36)}`;
  const address = {
    fullName: "Invite API Buyer",
    phoneNumber: "+923005556667",
    addressLine1: "9 API Lane",
    city: "Karachi",
    state: "Sindh",
    postalCode: "75120",
    country: "Pakistan",
  };
  let productId = "";
  let hiddenId = "";
  let orderId = "";
  let signedOrderId = "";
  const extraOrderIds: string[] = [];
  let userId = "";
  const token = randomBytes(32).toString("base64url");
  const signedToken = randomBytes(32).toString("base64url");

  const makeOrder = async (email: string | null, user: boolean, suffix = "") => {
    const order = await prisma.order.create({
      data: {
        orderNumber: `${runId}-${user ? "user" : "guest"}${suffix}-long`,
        displayNumber: `IBD-${runId.toUpperCase().slice(0, 4)}${user ? "U" : "G"}${suffix.toUpperCase().slice(0, 3)}`,
        userId: user ? userId : null,
        status: "DELIVERED",
        paymentMethod: "COD",
        paymentStatus: "PAID",
        subtotal: 1000,
        total: 1000,
        guestEmail: email,
        shippingAddress: JSON.stringify(address),
        billingAddress: JSON.stringify(address),
        deliveredAt: new Date(),
        items: {
          create: [
            {
              productId,
              productName: `Visible ${runId}`,
              sku: `${runId}-v`,
              quantity: 1,
              unitPrice: 500,
              totalPrice: 500,
            },
            {
              productId: hiddenId,
              productName: `Hidden ${runId}`,
              sku: `${runId}-h`,
              quantity: 1,
              unitPrice: 500,
              totalPrice: 500,
            },
          ],
        },
      },
    });
    return order.id;
  };

  const makeInvite = async (orderId: string, email: string, inviteToken: string, expiresAt: Date) =>
    prisma.reviewInvite.create({
      data: {
        orderId,
        email,
        scheduledFor: new Date(Date.now() - 60 * 60 * 1000),
        sentAt: new Date(Date.now() - 60 * 60 * 1000),
        expiresAt,
        tokenHash: hashInviteToken(inviteToken),
      },
    });

  beforeAll(async () => {
    await DatabaseClient.connect();
    const user = await prisma.user.create({
      data: { email: `${runId}@example.test`, fullName: "Sara Khan", role: "USER" },
    });
    userId = user.id;
    [productId, hiddenId] = (
      await Promise.all([
        prisma.product.create({
          data: {
            name: `Visible ${runId}`,
            slug: `${runId}-visible`,
            sku: `${runId}-v`,
            price: 500,
            stockQuantity: 5,
            isActive: true,
          },
        }),
        prisma.product.create({
          data: {
            name: `Hidden ${runId}`,
            slug: `${runId}-hidden`,
            sku: `${runId}-h`,
            price: 500,
            stockQuantity: 5,
            isActive: false,
          },
        }),
      ])
    ).map((p) => p.id);
    orderId = await makeOrder(`${runId}-guest@example.test`, false);
    signedOrderId = await makeOrder(null, true);
    await makeInvite(
      orderId,
      `${runId}-guest@example.test`,
      token,
      new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    );
    await makeInvite(
      signedOrderId,
      `${runId}@example.test`,
      signedToken,
      new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    );
  });

  afterAll(async () => {
    try {
      const allOrderIds = [orderId, signedOrderId, ...extraOrderIds];
      await prisma.review.deleteMany({ where: { productId: { in: [productId, hiddenId] } } });
      await prisma.reviewInvite.deleteMany({ where: { orderId: { in: allOrderIds } } });
      await prisma.orderItem.deleteMany({ where: { orderId: { in: allOrderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: allOrderIds } } });
      await prisma.product.deleteMany({ where: { id: { in: [productId, hiddenId] } } });
      await prisma.user.deleteMany({ where: { id: userId } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it("shows only first name, expiry and active products, with no order details", async () => {
    const answer = await lookupReviewInvite({ token });
    expect(answer.firstName).toBeTruthy();
    expect(answer.expiresAt).toBeInstanceOf(Date);
    expect(answer.products.map((p) => p.id)).toEqual([productId]);
    expect(answer.products[0]).toMatchObject({
      name: `Visible ${runId}`,
      option: null,
      reviewed: false,
    });
    expect(JSON.stringify(answer)).not.toContain(address.addressLine1);
    expect(JSON.stringify(answer)).not.toContain(`IBD-${runId.toUpperCase()}`);
  });

  it("submits one verified PENDING review per product and refuses a duplicate", async () => {
    const review = await submitInviteReview({
      token,
      productId,
      rating: 5,
      title: "Very useful",
      comment: "Clear explanations and quick delivery.",
      displayName: "Sara K.",
    });
    expect(review).toMatchObject({
      status: "PENDING",
      isVerifiedPurchase: true,
      displayName: "Sara K.",
    });
    expect((await lookupReviewInvite({ token })).products[0]?.reviewed).toBe(true);
    await expect(
      submitInviteReview({ token, productId, rating: 4, displayName: "Sara K." }),
    ).rejects.toThrow("already reviewed");
  });

  it("refuses hidden products and gives one generic error for bad, expired or cancelled tokens", async () => {
    await expect(
      submitInviteReview({ token, productId: hiddenId, rating: 5, displayName: "Sara K." }),
    ).rejects.toThrow("no longer available");
    const message = "This review link is no longer valid";
    await expect(lookupReviewInvite({ token: "not-a-token" })).rejects.toThrow(message);
    await expect(
      submitInviteReview({ token: "not-a-token", productId, rating: 5, displayName: "Sara K." }),
    ).rejects.toThrow(message);

    const expiredToken = randomBytes(32).toString("base64url");
    const expiredOrder = await makeOrder("expired@example.test", false, "expired");
    extraOrderIds.push(expiredOrder);
    const expired = await makeInvite(
      expiredOrder,
      "expired@example.test",
      expiredToken,
      new Date(Date.now() - 1000),
    );
    await prisma.reviewInvite.update({
      where: { id: expired.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(lookupReviewInvite({ token: expiredToken })).rejects.toThrow(message);

    const cancelledToken = randomBytes(32).toString("base64url");
    const cancelledOrder = await makeOrder("cancelled@example.test", false, "cancelled");
    extraOrderIds.push(cancelledOrder);
    const cancelled = await makeInvite(
      cancelledOrder,
      "cancelled@example.test",
      cancelledToken,
      new Date(Date.now() + 24 * 60 * 60 * 1000),
    );
    await prisma.reviewInvite.update({
      where: { id: cancelled.id },
      data: { cancelledAt: new Date() },
    });
    await expect(lookupReviewInvite({ token: cancelledToken })).rejects.toThrow(message);
  });

  it("attaches an invited review to the order's account and keeps it out of public reads", async () => {
    const review = await submitInviteReview({
      token: signedToken,
      productId,
      rating: 4,
      comment: "Helpful reference book for revision.",
      displayName: "Sara K.",
    });
    const row = await prisma.review.findUniqueOrThrow({ where: { id: review.id } });
    expect(row.userId).toBe(userId);
    expect(row.status).toBe("PENDING");
    const publicReviews = await getProductReviews(productId, {
      page: 1,
      limit: 10,
      sortBy: "createdAt",
      sortOrder: "desc",
    });
    expect(publicReviews.reviews).toHaveLength(0);
  });
});
