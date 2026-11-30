/**
 * Spec 053 §5 — one order per checkout attempt. Real local database, because
 * the claim is enforced by a unique constraint and two requests run in parallel.
 */
import { jest, it, expect, beforeAll, afterAll } from "@jest/globals";
import crypto from "crypto";
import {
  announceSkippedDbSuite,
  dbTestsAvailable,
  describeDb,
} from "../helpers/db-availability.js";
import DatabaseClient, { prisma } from "@config/database.js";
import type { CreateOrderData } from "@validators/order.validator.js";

const SUITE = "order-idempotency.db";
announceSkippedDbSuite(SUITE);

const { createOrderWithIdempotency, deleteExpiredIdempotencyKeys, idempotencyScope } =
  await import("@services/idempotency.service.js");

const RUN = `idem${crypto.randomBytes(4).toString("hex")}`;
const PRODUCT_SLUG = `${RUN}-widget`;
const EMAIL_PREFIX = `${RUN}-`;
const USER_EMAIL = `${EMAIL_PREFIX}user@example.test`;
let productId = "";
let userId = "";
let counter = 0;
const usedScopes = new Set<string>();

/** Register the guest's scope for cleanup and return it for assertions. */
const scopeFor = (email: string): string => {
  const scope = idempotencyScope(undefined, email);
  usedScopes.add(scope);
  return scope;
};

const nextEmail = () => `${EMAIL_PREFIX}${(counter += 1)}@example.test`;

const address = {
  fullName: "Idempotency Buyer",
  phoneNumber: "+923005556667",
  addressLine1: "7 Retry Lane",
  city: "Lahore",
  state: "Punjab",
  postalCode: "54000",
  country: "Pakistan",
};

const payload = (email: string, extra: Partial<CreateOrderData> = {}): CreateOrderData => ({
  shippingAddress: { ...address },
  billingAddress: { ...address },
  paymentMethod: "COD",
  sameAsShipping: true,
  createAccount: false,
  guestEmail: email,
  guestPhone: address.phoneNumber,
  guestFullName: address.fullName,
  items: [{ productId, quantity: 1 }],
  ...extra,
});

const readStock = async () =>
  (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity;

beforeAll(async () => {
  if (!dbTestsAvailable()) return;
  jest.setTimeout(90_000);
  await DatabaseClient.connect();
  const product = await prisma.product.create({
    data: {
      name: "Idempotency Test Widget",
      slug: PRODUCT_SLUG,
      sku: `${RUN}-SKU`,
      price: "999.00",
      stockQuantity: 50,
      description: "Fixture for the order idempotency suite",
      isActive: true,
    },
  });
  productId = product.id;

  const user = await prisma.user.create({
    data: {
      email: USER_EMAIL,
      fullName: "Idempotency User",
      phoneNumber: address.phoneNumber,
      password: "fixture-not-a-real-hash",
    },
  });
  userId = user.id;
  await prisma.cart.create({
    data: { userId, items: { create: [{ productId, quantity: 1 }] } },
  });
});

afterAll(async () => {
  if (!dbTestsAvailable()) return;
  const orders = await prisma.order.findMany({
    where: { OR: [{ guestEmail: { startsWith: EMAIL_PREFIX } }, { userId }] },
    select: { id: true },
  });
  const ids = orders.map((order) => order.id);
  await prisma.payment.deleteMany({ where: { orderId: { in: ids } } });
  await prisma.orderItem.deleteMany({ where: { orderId: { in: ids } } });
  await prisma.order.deleteMany({ where: { id: { in: ids } } });
  await prisma.emailLog.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
  await prisma.product.deleteMany({ where: { slug: PRODUCT_SLUG } });
  await prisma.idempotencyKey.deleteMany({ where: { scope: { in: [...usedScopes] } } });
  await prisma.cart.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { email: USER_EMAIL } });
  await DatabaseClient.disconnect();
});

describeDb(SUITE, () => {
  it("creates one order for a new key and records the order id on the claim", async () => {
    const email = nextEmail();
    const key = crypto.randomUUID();
    const { order, replayed } = await createOrderWithIdempotency(payload(email), undefined, key);
    expect(replayed).toBe(false);
    const claim = await prisma.idempotencyKey.findUniqueOrThrow({
      where: { scope_key: { scope: scopeFor(email), key } },
    });
    expect(claim.orderId).toBe(order.id);
    expect(claim.requestHash).toMatch(/^[0-9a-f]{64}$/);
    // No password hash / lock state in the order response, on create or replay.
    expect(JSON.stringify(order)).not.toContain('"password"');
    expect(JSON.stringify(order)).not.toContain('"tokenVersion"');
  });

  it("replays a signed-in order by user scope without exposing the password hash", async () => {
    const key = crypto.randomUUID();
    const first = await createOrderWithIdempotency(payload(USER_EMAIL), userId, key);
    expect(first.replayed).toBe(false);
    expect(first.order.user).toMatchObject({ id: userId, email: USER_EMAIL });
    expect(Object.keys(first.order.user ?? {}).sort()).toEqual([
      "email",
      "fullName",
      "id",
      "phoneNumber",
    ]);

    const second = await createOrderWithIdempotency(payload(USER_EMAIL), userId, key);
    expect(second.replayed).toBe(true);
    expect(second.order.user).toEqual(first.order.user);
    const claim = await prisma.idempotencyKey.findUniqueOrThrow({
      where: { scope_key: { scope: `user:${userId}`, key } },
    });
    expect(claim.orderId).toBe(first.order.id);
  });

  it("replays the same order for the same key and body without taking stock again", async () => {
    const email = nextEmail();
    const key = crypto.randomUUID();
    const first = await createOrderWithIdempotency(payload(email), undefined, key);
    const stockAfterFirst = await readStock();

    const second = await createOrderWithIdempotency(payload(email), undefined, key);
    expect(second.replayed).toBe(true);
    expect(second.order.id).toBe(first.order.id);
    expect(second.order).toEqual(first.order);
    expect(await readStock()).toBe(stockAfterFirst);
    expect(await prisma.order.count({ where: { guestEmail: email } })).toBe(1);
    expect(await prisma.emailLog.count({ where: { email } })).toBe(1);
  });

  it("refuses the same key with a different body", async () => {
    const email = nextEmail();
    const key = crypto.randomUUID();
    await createOrderWithIdempotency(payload(email), undefined, key);
    await expect(
      createOrderWithIdempotency(payload(email, { notes: "different" }), undefined, key),
    ).rejects.toMatchObject({ statusCode: 422 });
  });

  it("refuses a claim that is still running, and retakes one older than two minutes", async () => {
    const email = nextEmail();
    const key = crypto.randomUUID();
    await prisma.idempotencyKey.create({
      data: {
        scope: scopeFor(email),
        key,
        requestHash: "a".repeat(64),
      },
    });
    await expect(createOrderWithIdempotency(payload(email), undefined, key)).rejects.toMatchObject({
      statusCode: 409,
      code: "ORDER_IN_PROGRESS",
    });

    await prisma.idempotencyKey.updateMany({
      where: { scope: scopeFor(email), key },
      data: { createdAt: new Date(Date.now() - 3 * 60_000) },
    });
    const result = await createOrderWithIdempotency(payload(email), undefined, key);
    expect(result.replayed).toBe(false);
  });

  it("deletes the claim when an attempt fails, so a retry can succeed", async () => {
    const email = nextEmail();
    const key = crypto.randomUUID();
    await expect(
      createOrderWithIdempotency({ ...payload(email), items: [] }, undefined, key),
    ).rejects.toThrow();
    expect(await prisma.idempotencyKey.count({ where: { scope: scopeFor(email), key } })).toBe(0);

    const retry = await createOrderWithIdempotency(payload(email), undefined, key);
    expect(retry.replayed).toBe(false);
  });

  it("creates only one order when two requests with the same key run at once", async () => {
    const email = nextEmail();
    const key = crypto.randomUUID();
    const stockBefore = await readStock();
    const results = await Promise.allSettled([
      createOrderWithIdempotency(payload(email), undefined, key),
      createOrderWithIdempotency(payload(email), undefined, key),
    ]);
    // The second call either replays the saved order (it arrived after commit)
    // or is told the first is still running (spec 053 §5). Both are correct.
    const rejected = results.filter((r) => r.status === "rejected");
    expect(rejected.length).toBeLessThanOrEqual(1);
    for (const result of rejected) {
      expect((result as PromiseRejectedResult).reason).toMatchObject({
        code: "ORDER_IN_PROGRESS",
      });
    }
    expect(await prisma.order.count({ where: { guestEmail: email } })).toBe(1);
    expect(await readStock()).toBe(stockBefore - 1);
  });

  it("the daily cleanup deletes claims older than 24 hours but keeps recent ones", async () => {
    const email = nextEmail();
    const oldKey = crypto.randomUUID();
    const recentKey = crypto.randomUUID();
    await prisma.idempotencyKey.createMany({
      data: [
        {
          scope: scopeFor(email),
          key: oldKey,
          requestHash: "b".repeat(64),
          createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
        },
        {
          scope: scopeFor(email),
          key: recentKey,
          requestHash: "c".repeat(64),
        },
      ],
    });
    await deleteExpiredIdempotencyKeys();
    expect(
      await prisma.idempotencyKey.count({ where: { scope: scopeFor(email), key: oldKey } }),
    ).toBe(0);
    expect(
      await prisma.idempotencyKey.count({ where: { scope: scopeFor(email), key: recentKey } }),
    ).toBe(1);
  });
});
