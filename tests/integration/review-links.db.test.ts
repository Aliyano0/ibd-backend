/**
 * Spec 072 — review links made by staff, through the real routes against local `ibd_test`.
 * Case ids: L order link, Q quick link, G list and state, N names, C cancel and clean-up, A access, M moderation.
 */
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { beforeAll, afterAll, jest, expect, it } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { clearStoreSettingsCache } from "@services/store-settings.service.js";
import {
  hashInviteToken,
  lookupReviewInvite,
  sendDueReviewInvites,
  submitInviteReview,
} from "@services/review-invite.service.js";
import { createReview, setReviewStatus } from "@services/review.service.js";
import { createOrderReviewLink, deleteOldQuickLinks } from "@services/review-link.service.js";
import { createTestUser, type TestUser } from "../helpers/auth.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";

jest.setTimeout(120_000);
announceSkippedDbSuite("review-links.db");

const { errorHandler, notFoundHandler } = await import("@middleware/error.middleware.js");
const { requestIdMiddleware } = await import("@middleware/logging.middleware.js");
const { default: reviewRoutes } = await import("@routes/review.routes.js");

const API = "/api/v1";
const app = express();
app.use(requestIdMiddleware);
app.use(express.json());
app.use(cookieParser());
app.use(API, reviewRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

const DAY = 24 * 60 * 60 * 1000;
const GONE = "This review link is no longer valid";

interface MadeLink {
  url: string;
  expiresAt: string;
  customerName: string | null;
  products: string[];
}
const linkOf = (res: { body: unknown }): MadeLink => (res.body as { data: MadeLink }).data;
const dataOf = <T>(res: { body: unknown }): T => (res.body as { data: T }).data;
const messageOf = (res: { body: unknown }): string => (res.body as { message: string }).message;
const tokenOf = (link: { url: string }): string => link.url.split("/review/")[1]!;

describeDb("Review links made by staff (spec 072)", () => {
  const runId = `rl${Date.now().toString(36)}`;
  let admin: TestUser;
  let moderator: TestUser;
  let customer: TestUser;
  let pen = "";
  let book = "";
  let hidden = "";
  const orderIds: string[] = [];
  const setting = "feature.review_invites";

  const order = async (
    options: {
      status?: "CONFIRMED" | "DELIVERED";
      paid?: "PAID" | "REFUNDED";
      products?: string[];
      userId?: string;
      email?: string;
      name?: string;
    } = {},
  ): Promise<string> => {
    const address = JSON.stringify({
      fullName: options.name ?? "Bilal Ahmed",
      phoneNumber: "+923005556667",
      addressLine1: "3 Link Lane",
      city: "Karachi",
      state: "Sindh",
      country: "Pakistan",
    });
    const n = orderIds.length;
    const row = await prisma.order.create({
      data: {
        orderNumber: `${runId}-${n}-long`,
        displayNumber: `IBD-${runId.toUpperCase().slice(-5)}${n}`,
        userId: options.userId ?? null,
        guestEmail: options.email ?? null,
        guestPhone: "+923005556667",
        status: options.status ?? "DELIVERED",
        paymentMethod: "COD",
        paymentStatus: options.paid ?? "PAID",
        subtotal: 100,
        total: 100,
        shippingAddress: address,
        billingAddress: address,
        items: {
          create: (options.products ?? [pen, book]).map((productId, i) => ({
            productId,
            productName: `${runId} item`,
            sku: `${runId}-${i}`,
            quantity: 1,
            unitPrice: 50,
            totalPrice: 50,
          })),
        },
      },
    });
    orderIds.push(row.id);
    return row.id;
  };

  const orderLink = (orderId: string, who: TestUser = moderator) =>
    request(app)
      .post(`${API}/admin/orders/${orderId}/review-link`)
      .set("Authorization", who.bearer);
  const status = (orderId: string) =>
    request(app)
      .get(`${API}/admin/orders/${orderId}/review-link`)
      .set("Authorization", moderator.bearer);
  const quickLink = (body: object, who: TestUser = admin) =>
    request(app).post(`${API}/admin/review-links`).set("Authorization", who.bearer).send(body);
  const review = (token: string, productId: string) =>
    submitInviteReview({ token, productId, rating: 4, displayName: "Bilal A." });

  beforeAll(async () => {
    await DatabaseClient.connect();
    [admin, moderator, customer] = await Promise.all([
      createTestUser("ADMIN", `${runId}-admin@example.test`),
      createTestUser("MODERATOR", `${runId}-mod@example.test`),
      createTestUser("USER", `${runId}-user@example.test`),
    ]);
    const product = async (suffix: string, isActive = true) =>
      (
        await prisma.product.create({
          data: {
            name: `${runId} ${suffix}`,
            slug: `${runId}-${suffix}`,
            sku: `${runId}-${suffix}`,
            price: 50,
            stockQuantity: 7,
            isActive,
          },
        })
      ).id;
    pen = await product("pen");
    book = await product("book");
    hidden = await product("hidden", false);
  });

  afterAll(async () => {
    try {
      const productIds = [pen, book, hidden];
      const userIds = [admin.id, moderator.id, customer.id];
      await prisma.review.deleteMany({ where: { productId: { in: productIds } } });
      await prisma.reviewInvite.deleteMany({
        where: { OR: [{ orderId: { in: orderIds } }, { createdById: { in: userIds } }] },
      });
      await prisma.reviewInvite.deleteMany({ where: { customerName: { startsWith: runId } } });
      await prisma.emailLog.deleteMany({ where: { email: { startsWith: runId } } });
      await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.storeSetting.deleteMany({ where: { key: setting } });
      clearStoreSettingsCache();
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it("L1: a moderator makes a 30-day link for a delivered order without an email", async () => {
    const orderId = await order();
    const res = await orderLink(orderId);
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    const link = linkOf(res);
    expect(link.customerName).toBe("Bilal Ahmed");
    expect(link.products.sort()).toEqual([`${runId} book`, `${runId} pen`]);
    const days = (new Date(link.expiresAt).getTime() - Date.now()) / DAY;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);

    const row = await prisma.reviewInvite.findUniqueOrThrow({ where: { orderId } });
    expect(row).toMatchObject({ email: null, channel: "STAFF", createdById: moderator.id });
    expect(row.tokenHash).toBe(hashInviteToken(tokenOf(link)));
    expect(JSON.stringify(row)).not.toContain(tokenOf(link));

    const page = await lookupReviewInvite({ token: tokenOf(link) });
    expect(page).toMatchObject({
      kind: "ORDER",
      firstName: "Bilal",
      suggestedDisplayName: "Bilal A.",
    });
    expect(await review(tokenOf(link), pen)).toMatchObject({
      isVerifiedPurchase: true,
      status: "PENDING",
    });
  });

  it("L2: refuses an order that is not delivered, refunded, off sale, unknown or fully reviewed", async () => {
    const refused = async (orderId: string, message: string) => {
      const res = await orderLink(orderId);
      expect(res.status).toBe(400);
      expect(messageOf(res)).toContain(message);
    };
    await refused(await order({ status: "CONFIRMED" }), "once the order is delivered");
    await refused(await order({ paid: "REFUNDED" }), "refunded");
    await refused(await order({ products: [hidden] }), "on sale any more");
    expect((await orderLink("nope")).status).toBe(404);

    const orderId = await order({ products: [pen] });
    await review(tokenOf(linkOf(await orderLink(orderId))), pen);
    await refused(orderId, "has been reviewed");
  });

  it("L3: a new link ends the old one, and reviews already sent stay closed", async () => {
    const orderId = await order();
    const first = tokenOf(linkOf(await orderLink(orderId)));
    await review(first, pen);
    const again = linkOf(await orderLink(orderId, admin));
    expect(again.products).toEqual([`${runId} book`]);
    await expect(lookupReviewInvite({ token: first })).rejects.toThrow(GONE);
    const page = await lookupReviewInvite({ token: tokenOf(again) });
    expect(page.products.find((p) => p.id === pen)?.reviewed).toBe(true);
    await expect(review(tokenOf(again), pen)).rejects.toThrow("already reviewed");
    await review(tokenOf(again), book);
  });

  it("L4: two staff members at once leave one working link", async () => {
    const orderId = await order();
    const links = await Promise.all([
      createOrderReviewLink(orderId, admin.id),
      createOrderReviewLink(orderId, moderator.id),
      createOrderReviewLink(orderId, admin.id),
    ]);
    const works = await Promise.all(
      links.map((link) =>
        lookupReviewInvite({ token: tokenOf(link) }).then(
          () => true,
          () => false,
        ),
      ),
    );
    expect(works.filter(Boolean)).toHaveLength(1);
    expect(await prisma.reviewInvite.count({ where: { orderId } })).toBe(1);
  });

  it("L5: replaces a planned email, which is then not sent", async () => {
    await prisma.storeSetting.upsert({
      where: { key: setting },
      create: { key: setting, value: "true" },
      update: { value: "true" },
    });
    clearStoreSettingsCache();
    const email = `${runId}-l5@example.test`;
    const orderId = await order({ email });
    await prisma.reviewInvite.create({
      data: { orderId, email, scheduledFor: new Date(Date.now() - 60_000) },
    });
    expect(dataOf<{ state: string }>(await status(orderId)).state).toBe("EMAIL_WAITING");

    const link = linkOf(await orderLink(orderId));
    await sendDueReviewInvites();
    expect(await prisma.emailLog.count({ where: { email } })).toBe(0);
    expect((await lookupReviewInvite({ token: tokenOf(link) })).products).toHaveLength(2);
  });

  it("L6: a refund ends the link, for looking and for sending", async () => {
    const orderId = await order();
    const token = tokenOf(linkOf(await orderLink(orderId)));
    await prisma.order.update({ where: { id: orderId }, data: { paymentStatus: "REFUNDED" } });
    await expect(lookupReviewInvite({ token })).rejects.toThrow(GONE);
    await expect(review(token, pen)).rejects.toThrow(GONE);
    expect(dataOf<{ state: string }>(await status(orderId)).state).toBe("CANCELLED");
  });

  it("Q1: a quick link touches no stock or order, and its review is verified after approval", async () => {
    const before = await prisma.order.count({ where: { id: { notIn: orderIds } } });
    const res = await quickLink({ customerName: `${runId} Hina`, productIds: [book, pen] });
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    const token = tokenOf(linkOf(res));
    expect(await lookupReviewInvite({ token })).toMatchObject({ kind: "QUICK" });

    const { totalReviews } = await prisma.product.findUniqueOrThrow({ where: { id: book } });
    const sent = await review(token, book);
    expect(sent).toMatchObject({ isVerifiedPurchase: true, status: "PENDING" });
    await expect(review(token, book)).rejects.toThrow("already reviewed");
    await expect(review(token, hidden)).rejects.toThrow("not part of this link");
    const waiting = await prisma.product.findUniqueOrThrow({ where: { id: book } });
    expect(waiting).toMatchObject({ stockQuantity: 7, totalReviews });
    await setReviewStatus(sent.id, { status: "APPROVED" }, admin.id);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: book } })).toMatchObject({
      stockQuantity: 7,
      totalReviews: totalReviews + 1,
    });
    expect(await prisma.order.count({ where: { id: { notIn: orderIds } } })).toBe(before);
    await setReviewStatus(sent.id, { status: "REJECTED" }, admin.id);
  });

  it("Q2: refuses wrong fields, products off sale and unknown products", async () => {
    const good = { customerName: `${runId} X`, productIds: [pen] };
    const status = async (body: object) => (await quickLink(body)).status;
    expect(await status({ ...good, customerName: "A" })).toBe(422);
    expect(await status({ ...good, customerName: "<b>Ali</b>" })).toBe(422);
    expect(await status({ ...good, productIds: [] })).toBe(422);
    expect(await status({ ...good, productIds: [pen, pen] })).toBe(422);
    expect(await status({ ...good, productIds: Array.from({ length: 21 }, () => pen) })).toBe(422);
    expect(await status({ ...good, productIds: [hidden] })).toBe(400);
    expect(await status({ ...good, productIds: ["cmx123456789012345678901"] })).toBe(404);
  });

  it("G1: the order's state follows the link, and never carries it", async () => {
    const orderId = await order();
    const state = async () => dataOf<Record<string, unknown>>(await status(orderId));
    expect(await state()).toMatchObject({ id: null, state: "NONE", reviewed: 0, total: 2 });

    const token = tokenOf(linkOf(await orderLink(orderId)));
    const active = await state();
    expect(active).toMatchObject({
      state: "ACTIVE",
      channel: "STAFF",
      createdBy: "Test MODERATOR",
      reviewed: 0,
      total: 2,
    });
    expect(JSON.stringify(active)).not.toContain(token);
    expect(JSON.stringify(active)).not.toContain(hashInviteToken(token));

    await review(token, pen);
    expect(await state()).toMatchObject({ state: "ACTIVE", reviewed: 1 });
    await prisma.reviewInvite.update({
      where: { orderId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await state()).toMatchObject({ state: "EXPIRED" });
    await expect(review(token, book)).rejects.toThrow(GONE);
    await review(tokenOf(linkOf(await orderLink(orderId))), book);
    expect(await state()).toMatchObject({ state: "DONE", reviewed: 2 });
    expect((await status("nope")).status).toBe(404);
  });

  it("G2: a product reviewed from the account counts as reviewed on the link", async () => {
    const orderId = await order({ userId: customer.id, name: "Someone Else" });
    await createReview(customer.id, { productId: pen, rating: 5 });
    const link = linkOf(await orderLink(orderId));
    expect(link).toMatchObject({ customerName: "Test USER", products: [`${runId} book`] });
    const page = await lookupReviewInvite({ token: tokenOf(link) });
    expect(page.products.find((p) => p.id === pen)?.reviewed).toBe(true);
    expect(dataOf<object>(await status(orderId))).toMatchObject({ reviewed: 1, total: 2 });
  });

  it("G3: the list shows staff links only, newest first, with the order or the typed name", async () => {
    const orderId = await order();
    await orderLink(orderId);
    await quickLink({ customerName: `${runId} Last`, productIds: [pen] });
    const res = await request(app)
      .get(`${API}/admin/review-links?page=1&limit=2`)
      .set("Authorization", admin.bearer);
    const { links, pagination } = dataOf<{
      links: Record<string, unknown>[];
      pagination: { total: number };
    }>(res);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({
      customerName: `${runId} Last`,
      order: null,
      products: [`${runId} pen`],
      createdBy: "Test ADMIN",
      state: "ACTIVE",
    });
    expect(links[1]).toMatchObject({ order: { id: orderId }, createdBy: "Test MODERATOR" });
    expect(pagination.total).toBeGreaterThanOrEqual(2);
    expect(await prisma.reviewInvite.count({ where: { channel: "STAFF" } })).toBe(pagination.total);
  });

  it("N1: suggested names never come from the email address", async () => {
    const email = `${runId}-secretname@example.test`;
    const named = async (name: string) => {
      const link = linkOf(await orderLink(await order({ email, name })));
      return lookupReviewInvite({ token: tokenOf(link) });
    };
    expect(await named("Ayesha")).toMatchObject({
      firstName: "Ayesha",
      suggestedDisplayName: "Ayesha",
    });
    expect(await named(" ")).toMatchObject({ firstName: "", suggestedDisplayName: "Customer" });
    expect(await named("A")).toMatchObject({ suggestedDisplayName: "Customer" });
    expect((await named("<b>Zoya</b> Khan")).suggestedDisplayName).not.toMatch(/[<>]/);
  });

  it("C1: cancelling stops the link at once; only an admin cancels a quick link", async () => {
    const orderId = await order();
    const token = tokenOf(linkOf(await orderLink(orderId)));
    const { id } = await prisma.reviewInvite.findUniqueOrThrow({ where: { orderId } });
    const cancel = (linkId: string, who: TestUser) =>
      request(app).delete(`${API}/admin/review-links/${linkId}`).set("Authorization", who.bearer);
    expect((await cancel(id, moderator)).status).toBe(200);
    expect((await cancel(id, moderator)).status).toBe(200);
    await expect(lookupReviewInvite({ token })).rejects.toThrow(GONE);
    expect(dataOf<object>(await status(orderId))).toMatchObject({ state: "CANCELLED" });

    await quickLink({ customerName: `${runId} Omar`, productIds: [pen] });
    const quick = await prisma.reviewInvite.findFirstOrThrow({
      where: { customerName: `${runId} Omar` },
    });
    expect((await cancel(quick.id, moderator)).status).toBe(403);
    expect((await cancel(quick.id, admin)).status).toBe(200);
    expect((await cancel("nope", admin)).status).toBe(404);
  });

  it("C2: clean-up takes only unused quick links that ended over 90 days ago", async () => {
    const make = (name: string, data: object) =>
      prisma.reviewInvite.create({
        data: {
          customerName: `${runId} ${name}`,
          channel: "STAFF",
          scheduledFor: new Date(),
          sentAt: new Date(),
          expiresAt: new Date(Date.now() + DAY),
          ...data,
        },
      });
    const old = new Date(Date.now() - 91 * DAY);
    const recent = new Date(Date.now() - 89 * DAY);
    const orderId = await order();
    await Promise.all([
      make("c2 expired", { expiresAt: old }),
      make("c2 cancelled", { cancelledAt: old }),
      make("c2 recent", { expiresAt: recent }),
      make("c2 open", {}),
      make("c2 used", {
        expiresAt: old,
        reviews: { create: { productId: pen, rating: 5, guestName: "Kept" } },
      }),
      make("c2 order", { expiresAt: old, orderId }),
    ]);
    // The review email switch does not matter here
    expect(await deleteOldQuickLinks()).toBeGreaterThanOrEqual(2);
    const left = await prisma.reviewInvite.findMany({
      where: { customerName: { startsWith: `${runId} c2` } },
      select: { customerName: true },
    });
    expect(left.map((row) => row.customerName).sort()).toEqual(
      ["open", "order", "recent", "used"].map((name) => `${runId} c2 ${name}`),
    );
  });

  it("A1: only the right roles reach each route", async () => {
    const orderId = await order();
    const calls: [string, string, number, number][] = [
      ["get", `/admin/orders/${orderId}/review-link`, 200, 200],
      ["post", `/admin/orders/${orderId}/review-link`, 201, 201],
      ["get", "/admin/review-links", 403, 200],
      ["post", "/admin/review-links", 403, 422],
      ["delete", "/admin/review-links/nope", 404, 404],
    ];
    for (const [method, path, asModerator, asAdmin] of calls) {
      const call = (who?: TestUser) => {
        const req = request(app)[method as "get" | "post" | "delete"](`${API}${path}`);
        return who ? req.set("Authorization", who.bearer) : req;
      };
      expect([method, path, (await call()).status]).toEqual([method, path, 401]);
      expect([method, path, (await call(customer)).status]).toEqual([method, path, 403]);
      expect([method, path, (await call(moderator)).status]).toEqual([method, path, asModerator]);
      expect([method, path, (await call(admin)).status]).toEqual([method, path, asAdmin]);
    }
  });

  it("M1: the approval list says where a review came from; the public answer does not", async () => {
    const quick = tokenOf(
      linkOf(await quickLink({ customerName: `${runId} Mina`, productIds: [pen] })),
    );
    const fromQuick = await review(quick, pen);
    const orderId = await order();
    const fromOrder = await review(tokenOf(linkOf(await orderLink(orderId))), pen);
    const list = async () => {
      const res = await request(app)
        .get(`${API}/admin/reviews?status=PENDING&productId=${pen}&limit=100`)
        .set("Authorization", admin.bearer);
      const { reviews } = dataOf<{ reviews: { id: string }[] }>(res);
      return (id: string) => reviews.find((row) => row.id === id);
    };
    let find = await list();
    expect(find(fromQuick.id)).toMatchObject({
      source: "QUICK_LINK",
      linkCreatedBy: "Test ADMIN",
    });
    expect(find(fromOrder.id)).toMatchObject({
      source: "STAFF_LINK",
      linkCreatedBy: "Test MODERATOR",
    });
    // A later link must not be credited with a review that came before it
    await orderLink(orderId, admin);
    find = await list();
    expect(find(fromOrder.id)).toMatchObject({ source: "ORDER", linkCreatedBy: null });
    expect(fromQuick).not.toHaveProperty("source");
    expect(fromQuick).not.toHaveProperty("linkCreatedBy");
  });
});
