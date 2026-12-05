/**
 * Spec 058: a saved checkout's resume link keeps working while the shopper who opened it keeps saving, and the
 * storefront is told when the checkout belongs to an account.
 */
import { jest, it, expect, beforeAll, afterAll } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import {
  continueDraftAsGuest,
  createOrUpdateDraft,
  resumeDraft,
} from "@services/draft-order.service.js";
import type { CreateDraftOrderData } from "@validators/payment.validator.js";
import { createTestUser } from "../helpers/auth.js";
import { announceSkippedDbSuite, describeDb } from "../helpers/db-availability.js";
import { USER_ROLES } from "@utils/constants.js";

jest.setTimeout(60_000);
announceSkippedDbSuite("draft-resume-token.db");

describeDb("Saved checkout resume links", () => {
  const runId = `drt${Date.now().toString(36)}`;
  const mail = (name: string) => `${runId}-${name}@example.test`;
  let productId = "";

  const draft = (extra: Partial<CreateDraftOrderData>, city = "Karachi"): CreateDraftOrderData => {
    const address = {
      fullName: "Resume Link Buyer",
      phoneNumber: "+923005556667",
      addressLine1: "9 Resume Lane",
      city,
      state: "Sindh",
      postalCode: "75120",
      country: "Pakistan",
    };
    return {
      shippingAddress: address,
      sameAsShipping: true,
      items: [{ productId, quantity: 1 }],
      paymentMethod: "COD",
      subtotal: 100,
      shippingCost: 0,
      discountAmount: 0,
      total: 100,
      ...extra,
    } as CreateDraftOrderData;
  };

  const cityOf = async (token: string) =>
    ((await resumeDraft(token)).draftOrder.shippingAddress as { city: string }).city;

  beforeAll(async () => {
    await DatabaseClient.connect();
    productId = (
      await prisma.product.create({
        data: {
          name: `Resume ${runId}`,
          slug: runId,
          sku: runId,
          price: 100,
          stockQuantity: 50,
        },
      })
    ).id;
  });

  afterAll(async () => {
    try {
      await prisma.draftOrder.deleteMany({
        where: {
          OR: [{ guestEmail: { startsWith: runId } }, { user: { email: { startsWith: runId } } }],
        },
      });
      await prisma.user.deleteMany({ where: { email: { startsWith: runId } } });
      await prisma.product.deleteMany({ where: { slug: runId } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  it("keeps the link working when the save sends its token back", async () => {
    const guestEmail = mail("kept");
    const first = await createOrUpdateDraft(draft({ guestEmail }));

    const second = await createOrUpdateDraft(
      draft({ guestEmail, resumeToken: first.resumeToken }, "Hyderabad"),
    );

    expect(second.resumeToken).toBe(first.resumeToken);
    expect(second.draftOrderId).toBe(first.draftOrderId);
    expect(await cityOf(first.resumeToken)).toBe("Hyderabad");
  });

  it("ends the old link when a save does not send it", async () => {
    const guestEmail = mail("rotated");
    const first = await createOrUpdateDraft(draft({ guestEmail }));

    const second = await createOrUpdateDraft(draft({ guestEmail }));

    expect(second.resumeToken).not.toBe(first.resumeToken);
    await expect(resumeDraft(first.resumeToken)).rejects.toMatchObject({ statusCode: 404 });
    expect(await cityOf(second.resumeToken)).toBe("Karachi");
  });

  // Anyone can save a checkout under a guest's email. Doing so must end the victim's link, never keep it pointing
  // at what the stranger saved.
  it("does not keep a link for a save that sends some other token", async () => {
    const victim = mail("victim");
    const first = await createOrUpdateDraft(draft({ guestEmail: victim }));
    const other = await createOrUpdateDraft(draft({ guestEmail: mail("other") }));

    for (const resumeToken of ["made-up-token", other.resumeToken]) {
      const saved = await createOrUpdateDraft(draft({ guestEmail: victim, resumeToken }, "Quetta"));
      expect(saved.resumeToken).not.toBe(resumeToken);
      expect(saved.resumeToken).not.toBe(first.resumeToken);
    }
    await expect(resumeDraft(first.resumeToken)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("keeps an account's link too, and says the checkout belongs to an account", async () => {
    const user = await createTestUser(USER_ROLES.USER, mail("account"));
    const first = await createOrUpdateDraft(draft({}), user.id);
    const second = await createOrUpdateDraft(draft({ resumeToken: first.resumeToken }), user.id);

    expect(second.resumeToken).toBe(first.resumeToken);
    expect((await resumeDraft(first.resumeToken)).draftOrder.accountCheckout).toBe(true);
  });

  describe("continuing an account's checkout as a guest", () => {
    const saved = async (name: string) => {
      const user = await createTestUser(USER_ROLES.USER, mail(name));
      const draftSaved = await createOrUpdateDraft(draft({}), user.id);
      return { user, email: mail(name), ...draftSaved };
    };

    it("moves it to the account's email as a guest checkout, under the same link", async () => {
      const { user, email, resumeToken, draftOrderId } = await saved("move");
      // A guest checkout already saved under that email is replaced
      const older = await createOrUpdateDraft(draft({ guestEmail: email }, "Sukkur"));

      await continueDraftAsGuest(resumeToken);

      const answer = await resumeDraft(resumeToken);
      expect(answer.draftOrder).toMatchObject({ accountCheckout: false, email });
      expect(await prisma.draftOrder.count({ where: { userId: user.id } })).toBe(0);
      await expect(resumeDraft(older.resumeToken)).rejects.toMatchObject({ statusCode: 404 });
      // A guest's save with the link then keeps it, so a reload works
      const again = await createOrUpdateDraft(draft({ guestEmail: email, resumeToken }));
      expect(again).toMatchObject({ resumeToken, draftOrderId });
    });

    it("can be asked twice", async () => {
      const { resumeToken } = await saved("twice");
      await continueDraftAsGuest(resumeToken);
      await expect(continueDraftAsGuest(resumeToken)).resolves.toBeUndefined();
    });

    it("refuses an unknown link and an expired one, changing nothing", async () => {
      const { user, resumeToken, draftOrderId } = await saved("expired");
      await prisma.draftOrder.update({
        where: { id: draftOrderId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      await expect(continueDraftAsGuest("made-up-token")).rejects.toMatchObject({
        statusCode: 404,
      });
      await expect(continueDraftAsGuest(resumeToken)).rejects.toMatchObject({ statusCode: 410 });
      expect(await prisma.draftOrder.count({ where: { userId: user.id } })).toBe(1);
    });
  });

  it("says a guest's checkout does not belong to an account", async () => {
    const saved = await createOrUpdateDraft(draft({ guestEmail: mail("plain") }));

    expect((await resumeDraft(saved.resumeToken)).draftOrder.accountCheckout).toBe(false);
  });
});
