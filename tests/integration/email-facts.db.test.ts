/**
 * Spec 062 phase 3: facts customer emails take from the database. A saved checkout is priced like the page its link
 * opens, and the delivery email names the order by its short number.
 */
import crypto from "node:crypto";
import { jest } from "@jest/globals";
import { describeDb } from "../helpers/db-availability.js";
import DatabaseClient, { prisma } from "../../src/config/database.ts";
import { resumeDraft, savedCheckoutEmail } from "../../src/services/draft-order.service.ts";
import { updateOrderStatus } from "../../src/services/order.service.ts";
import { hashToken } from "../../src/services/receipt-token.service.ts";

jest.setTimeout(60_000);

describeDb("Facts in customer emails", () => {
  const runId = `mailfact${Date.now().toString(36)}`;
  const guestEmail = `${runId}@example.test`;
  let categoryId: string;
  let productId: string;
  let variantId: string;

  beforeAll(async () => {
    await DatabaseClient.connect();
    categoryId = (await prisma.category.create({ data: { name: runId, slug: runId } })).id;
    const product = await prisma.product.create({
      data: {
        name: `Tape ${runId}`,
        slug: runId,
        sku: runId,
        price: 100,
        stockQuantity: 9,
        categories: { create: [{ categoryId }] },
        variants: {
          create: [
            {
              name: `Tape ${runId} - Red`,
              sku: `${runId}-red`,
              price: 140,
              stockQuantity: 9,
              attributes: "{}",
            },
          ],
        },
      },
      include: { variants: true },
    });
    productId = product.id;
    variantId = product.variants[0]!.id;
  });

  afterAll(async () => {
    try {
      await prisma.emailLog.deleteMany({ where: { email: guestEmail } });
      await prisma.draftOrder.deleteMany({ where: { guestEmail } });
      await prisma.order.deleteMany({ where: { guestEmail } });
      await prisma.product.deleteMany({ where: { id: productId } });
      await prisma.category.deleteMany({ where: { id: categoryId } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it("prices a saved checkout with the chosen option, as the resume link does", async () => {
    const token = crypto.randomBytes(32).toString("base64url");
    const draft = await prisma.draftOrder.create({
      data: {
        guestEmail,
        resumeTokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + 3_600_000),
        shippingAddress: {},
        billingAddress: {},
        items: [{ productId, variantId, quantity: 3 }],
        paymentMethod: "COD",
        subtotal: 1,
        shippingCost: 0,
        discountAmount: 0,
        total: 1,
      },
    });

    const email = await savedCheckoutEmail(draft);
    const page = await resumeDraft(token);

    expect(email.items).toEqual([
      { name: `Tape ${runId} - Red`, quantity: 3, price: 140, total: 420 },
    ]);
    expect(email.total).toBe(420);
    expect(email.total).toBe(page.revalidated.total);
    expect(email.shippingCost).toBeUndefined();
    expect(email.expiresAt).toEqual(draft.expiresAt);
  });

  it("names a delivered order by its short number", async () => {
    const displayNumber = `IBD-${runId.slice(-8).toUpperCase()}`;
    const order = await prisma.order.create({
      data: {
        displayNumber,
        guestEmail,
        status: "SHIPPED",
        paymentMethod: "COD",
        subtotal: 140,
        total: 140,
        shippingAddress: JSON.stringify({ fullName: "Fact Tester" }),
        billingAddress: JSON.stringify({ fullName: "Fact Tester" }),
      },
    });

    await updateOrderStatus(order.id, { status: "DELIVERED" });

    const log = await prisma.emailLog.findFirstOrThrow({
      where: { email: guestEmail, emailType: "ORDER_DELIVERED" },
    });
    expect(log.subject).toBe(`Order Delivered — ${displayNumber}`);
  });
});
