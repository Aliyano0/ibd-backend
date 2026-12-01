/**
 * Spec 055 §3–§5 — courier tracking: validation, the provider seam, the COD amount and the
 * public shipment view. Pure/fake-db tests only: no database, no email and no network.
 */
import { describe, it, expect, jest } from "@jest/globals";
import { shipmentFieldsSchema, updateOrderStatusSchema } from "@validators/order.validator.js";
import {
  courierCollectAmount,
  getCurrentShipment,
  listCourierNames,
  saveShipment,
  toPublicShipment,
} from "@services/courier/courier.service.js";
import { getCourierProvider, MANUAL_COURIER_CODE } from "@services/courier/index.js";

const valid = {
  courierName: "Speedy Courier",
  trackingNumber: "PK 123-456/7",
};

describe("shipment field validation (spec 055 §5)", () => {
  it("trims values and accepts letters, numbers, spaces, '-' and '/'", () => {
    expect(shipmentFieldsSchema.parse({ ...valid, courierName: "  Speedy Courier  " })).toEqual(
      valid,
    );
  });

  it("rejects empty or over-long names and numbers", () => {
    expect(shipmentFieldsSchema.safeParse({ ...valid, courierName: "   " }).success).toBe(false);
    expect(shipmentFieldsSchema.safeParse({ ...valid, courierName: "x".repeat(61) }).success).toBe(
      false,
    );
    expect(
      shipmentFieldsSchema.safeParse({ ...valid, trackingNumber: "x".repeat(81) }).success,
    ).toBe(false);
  });

  it("rejects script-bearing tracking numbers and non-https links", () => {
    expect(shipmentFieldsSchema.safeParse({ ...valid, trackingNumber: "<script>" }).success).toBe(
      false,
    );
    for (const url of [
      "http://example.com/t",
      "javascript:alert(1)",
      "https://example.com/ users",
    ]) {
      expect(shipmentFieldsSchema.safeParse({ ...valid, trackingUrl: url }).success).toBe(false);
    }
    expect(
      shipmentFieldsSchema.parse({ ...valid, trackingUrl: " https://example.com/t/1 " })
        .trackingUrl,
    ).toBe("https://example.com/t/1");
  });

  it("only allows shipment details on the SHIPPED status step", () => {
    expect(updateOrderStatusSchema.safeParse({ status: "SHIPPED", shipment: valid }).success).toBe(
      true,
    );
    expect(updateOrderStatusSchema.safeParse({ status: "SHIPPED" }).success).toBe(true);
    expect(
      updateOrderStatusSchema.safeParse({ status: "DELIVERED", shipment: valid }).success,
    ).toBe(false);
  });
});

describe("courier provider seam (spec 055 §4)", () => {
  it("registers only the manual provider and generates no public link", () => {
    expect(getCourierProvider(MANUAL_COURIER_CODE)?.code).toBe("manual");
    expect(getCourierProvider("unknown")).toBeNull();
    expect(getCourierProvider(MANUAL_COURIER_CODE)?.trackingUrl("PK-1")).toBeNull();
  });

  it("exposes only the three customer-safe shipment fields", () => {
    expect(
      toPublicShipment({
        id: "shp_1",
        orderId: "ord_1",
        courierCode: "manual",
        courierName: "Speedy Courier",
        trackingNumber: "PK-1",
        trackingUrl: "https://example.com/t/1",
        source: "MANUAL",
        externalId: "ext-1",
        createdByStaffId: "usr_1",
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    ).toEqual({
      courierName: "Speedy Courier",
      trackingNumber: "PK-1",
      trackingUrl: "https://example.com/t/1",
    });
    expect(toPublicShipment(null)).toBeNull();
  });

  it("collects the total only for unpaid COD orders", () => {
    expect(
      courierCollectAmount({ paymentMethod: "COD", paymentStatus: "PENDING", total: 1250 }),
    ).toBe(1250);
    expect(
      courierCollectAmount({ paymentMethod: "COD", paymentStatus: "FAILED", total: 1250 }),
    ).toBe(1250);
    expect(courierCollectAmount({ paymentMethod: "COD", paymentStatus: "PAID", total: 1250 })).toBe(
      0,
    );
    expect(
      courierCollectAmount({ paymentMethod: "XPAY_ONLINE", paymentStatus: "PAID", total: 1250 }),
    ).toBe(0);
  });
});

describe("shipment persistence goes through the courier service (spec 055 §3/§4)", () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    id: "shp_1",
    orderId: "ord_1",
    courierCode: "manual",
    courierName: "Speedy Courier",
    trackingNumber: "PK-1",
    trackingUrl: null,
    source: "MANUAL",
    externalId: null,
    createdByStaffId: "usr_1",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });

  const fakeDb = () => ({
    shipment: {
      findFirst: jest.fn(async () => null as unknown),
      create: jest.fn(async (args: { data: Record<string, unknown> }) => row(args.data)),
      update: jest.fn(async (args: { data: Record<string, unknown> }) => row(args.data)),
      findMany: jest.fn(async () => [{ courierName: "Alpha" }, { courierName: "Beta" }]),
    },
    order: { update: jest.fn(async () => row()) },
  });

  it("edits the current shipment and syncs Order.trackingNumber", async () => {
    const db = fakeDb();
    db.shipment.findFirst.mockResolvedValue(row());
    await saveShipment(db as never, {
      ...valid,
      orderId: "ord_1",
      newShipment: false,
      createdByStaffId: "usr_2",
    });
    expect(db.shipment.create).not.toHaveBeenCalled();
    expect(db.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "shp_1" },
        data: expect.objectContaining({
          courierCode: "manual",
          trackingNumber: valid.trackingNumber,
        }),
      }),
    );
    expect(db.order.update).toHaveBeenCalledWith({
      where: { id: "ord_1" },
      data: { trackingNumber: valid.trackingNumber },
    });
  });

  it("adds a new row for a re-send, or when no shipment exists", async () => {
    const db = fakeDb();
    await saveShipment(db as never, {
      ...valid,
      orderId: "ord_1",
      newShipment: false,
      createdByStaffId: "usr_1",
    });
    expect(db.shipment.create).toHaveBeenCalledTimes(1);

    db.shipment.findFirst.mockResolvedValue(row());
    await saveShipment(db as never, {
      ...valid,
      trackingNumber: "PK-2",
      orderId: "ord_1",
      newShipment: true,
      createdByStaffId: "usr_1",
    });
    expect(db.shipment.create).toHaveBeenCalledTimes(2);
  });

  it("loads the newest row and lists distinct names", async () => {
    const db = fakeDb();
    await getCurrentShipment(db as never, "ord_1");
    expect(db.shipment.findFirst).toHaveBeenCalledWith({
      where: { orderId: "ord_1" },
      orderBy: { createdAt: "desc" },
    });
    expect(await listCourierNames(db as never)).toEqual(["Alpha", "Beta"]);
  });
});
