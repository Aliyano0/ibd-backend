/**
 * Spec 058: "Email me my link". The shopper is signed out, so the address they type may be a guest's or an
 * account's. Both must get their saved checkout; the endpoint answers the same either way.
 */
import crypto from "node:crypto";
import { jest } from "@jest/globals";
import { describeDb } from "../helpers/db-availability.js";
import { createTestUser, type TestUser } from "../helpers/auth.js";
import DatabaseClient, { prisma } from "../../src/config/database.ts";
import { sendDraftResumeLink } from "../../src/services/draft-order.service.ts";

jest.setTimeout(60_000);

describeDb("Saved checkout link request", () => {
  const runId = `link${Date.now().toString(36)}`;
  let shopper: TestUser;
  let accountEmail: string;
  let categoryId: string;
  let productId: string;
  const guestEmail = `${runId}-guest@example.test`;

  const saveDraft = async (identity: { userId?: string; guestEmail?: string }) => {
    const hash = crypto.randomBytes(32).toString("hex");
    const draft = await prisma.draftOrder.create({
      data: {
        ...identity,
        resumeTokenHash: hash,
        expiresAt: new Date(Date.now() + 3_600_000),
        shippingAddress: { fullName: "Link Tester" },
        billingAddress: { fullName: "Link Tester" },
        items: [{ productId, quantity: 1 }],
        paymentMethod: "COD",
        subtotal: 100,
        shippingCost: 0,
        discountAmount: 0,
        total: 100,
      },
    });
    return { id: draft.id, hash };
  };

  const state = (id: string) => prisma.draftOrder.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    await DatabaseClient.connect();
    shopper = await createTestUser("USER", `${runId}-account@example.test`);
    accountEmail = (await prisma.user.findUniqueOrThrow({ where: { id: shopper.id } })).email;
    categoryId = (await prisma.category.create({ data: { name: runId, slug: runId } })).id;
    productId = (
      await prisma.product.create({
        data: {
          name: `Link product ${runId}`,
          slug: `${runId}-product`,
          sku: runId,
          price: 100,
          stockQuantity: 5,
          categories: { create: [{ categoryId }] },
        },
      })
    ).id;
  });

  afterAll(async () => {
    try {
      await prisma.draftOrder.deleteMany({
        where: { OR: [{ guestEmail }, { userId: shopper?.id ?? "none" }] },
      });
      await prisma.product.deleteMany({ where: { slug: { startsWith: runId } } });
      await prisma.category.deleteMany({ where: { id: categoryId } });
      await prisma.user.deleteMany({ where: { id: shopper?.id ?? "none" } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it.each(["guest", "account"])("finds a %s's saved checkout, whatever the case", async (kind) => {
    const asked = kind === "guest" ? guestEmail : accountEmail;
    const draft = await saveDraft(kind === "guest" ? { guestEmail } : { userId: shopper.id });

    expect(await sendDraftResumeLink(` ${asked.toUpperCase()} `)).toEqual({ sent: true });

    const after = await state(draft.id);
    expect(after.resumeTokenHash).not.toBe(draft.hash);
    expect(after.abandonedCartEmailSent).toBe(true);
    await prisma.draftOrder.delete({ where: { id: draft.id } });
  });

  it("finds nothing for another address, and leaves saved checkouts alone", async () => {
    const draft = await saveDraft({ userId: shopper.id });

    expect(await sendDraftResumeLink(`${runId}-nobody@example.test`)).toEqual({ sent: false });
    expect((await state(draft.id)).resumeTokenHash).toBe(draft.hash);
  });
});
