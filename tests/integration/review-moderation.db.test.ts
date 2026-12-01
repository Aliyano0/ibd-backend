/**
 * Spec 056 §1/§3/§7/§8 — moderation and public reads against the local `ibd_test` database.
 */
import { beforeAll, afterAll, jest, expect, it } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import {
  createReview,
  getProductReviews,
  listReviewsForModeration,
  setReviewStatus,
  updateReview,
} from "@services/review.service.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";

jest.setTimeout(120_000);
announceSkippedDbSuite("review-moderation.db");

describeDb("Review moderation and public reads (spec 056)", () => {
  const runId = `rv${Date.now().toString(36)}`;
  const address = {
    fullName: "Review Test Buyer",
    phoneNumber: "+923005556667",
    addressLine1: "5 Review Lane",
    city: "Karachi",
    state: "Sindh",
    postalCode: "75120",
    country: "Pakistan",
  };
  let productId = "";
  let orderId = "";
  let userId = "";
  let staffId = "";
  let inviteId = "";
  let signedReviewId = "";
  let guestReviewId = "";

  beforeAll(async () => {
    await DatabaseClient.connect();
    const [user, staff, product] = await Promise.all([
      prisma.user.create({
        data: { email: `${runId}@example.test`, fullName: "Review Buyer", role: "USER" },
      }),
      prisma.user.create({
        data: { email: `${runId}-staff@example.test`, fullName: "Review Staff", role: "ADMIN" },
      }),
      prisma.product.create({
        data: {
          name: `Review ${runId}`,
          slug: `${runId}-product`,
          sku: `${runId}-sku`,
          price: 500,
          stockQuantity: 10,
        },
      }),
    ]);
    userId = user.id;
    staffId = staff.id;
    productId = product.id;

    const order = await prisma.order.create({
      data: {
        orderNumber: `${runId}-long-reference`,
        displayNumber: `IBD-${runId.toUpperCase().slice(0, 6)}`,
        userId,
        status: "DELIVERED",
        paymentMethod: "COD",
        paymentStatus: "PAID",
        subtotal: 500,
        total: 500,
        shippingAddress: address,
        billingAddress: address,
        deliveredAt: new Date(),
        items: {
          create: [
            {
              productId,
              productName: product.name,
              sku: product.sku,
              quantity: 1,
              unitPrice: 500,
              totalPrice: 500,
            },
          ],
        },
      },
    });
    orderId = order.id;
    inviteId = (
      await prisma.reviewInvite.create({
        data: {
          orderId,
          email: "guest@example.test",
          scheduledFor: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        },
      })
    ).id;
  });

  afterAll(async () => {
    try {
      await prisma.review.deleteMany({ where: { productId } });
      await prisma.reviewInvite.deleteMany({ where: { orderId } });
      await prisma.orderItem.deleteMany({ where: { orderId } });
      await prisma.order.deleteMany({ where: { id: orderId } });
      await prisma.product.deleteMany({ where: { id: productId } });
      await prisma.user.deleteMany({ where: { id: { in: [userId, staffId] } } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it("starts every review PENDING, including signed-in ones", async () => {
    const review = await createReview(userId, {
      productId,
      rating: 5,
      title: "Excellent",
      comment: "A very good book for exam preparation.",
    });
    signedReviewId = review.id;
    expect(review.status).toBe("PENDING");
    expect(review.displayName).toBe("Review Buyer");
    expect(review).not.toHaveProperty("user");
  });

  it("never exposes a pending review publicly, even with an isApproved=false query", async () => {
    const result = await getProductReviews(productId, {
      page: 1,
      limit: 10,
      sortBy: "createdAt",
      sortOrder: "desc",
      isApproved: false,
    } as never);
    expect(result.reviews).toHaveLength(0);
    expect(result.ratings).toEqual([1, 2, 3, 4, 5].map((rating) => ({ rating, count: 0 })));
  });

  it("publishes on approval with real star counts, and re-pends on edit", async () => {
    await setReviewStatus(signedReviewId, { status: "APPROVED" }, staffId);
    let result = await getProductReviews(productId, {
      page: 1,
      limit: 10,
      sortBy: "createdAt",
      sortOrder: "desc",
    });
    expect(result.reviews).toHaveLength(1);
    expect(result.ratings[4]).toEqual({ rating: 5, count: 1 });

    await updateReview(signedReviewId, userId, { comment: "Changed after reading it again." });
    result = await getProductReviews(productId, {
      page: 1,
      limit: 10,
      sortBy: "createdAt",
      sortOrder: "desc",
    });
    expect(result.reviews).toHaveLength(0);
  });

  it("stores guest invite reviews with a display name and lists them for moderation", async () => {
    const guest = await createReview(
      null,
      { productId, rating: 4, comment: "Helpful notes inside." },
      { inviteId, orderId, guestName: "Guest Buyer" },
    );
    guestReviewId = guest.id;
    expect(guest).toMatchObject({ status: "PENDING", displayName: "Guest Buyer" });
    expect(guest.userId).toBeUndefined();

    const queue = await listReviewsForModeration({ status: "PENDING", page: 1, limit: 10 });
    expect(queue.reviews.map((r) => r.id)).toEqual(
      expect.arrayContaining([signedReviewId, guestReviewId]),
    );

    await setReviewStatus(guestReviewId, { status: "REJECTED" }, staffId);
    const rejected = await listReviewsForModeration({ status: "REJECTED", page: 1, limit: 10 });
    expect(rejected.reviews.map((r) => r.id)).toContain(guestReviewId);
  });
});
