import { prisma } from "@config/database.js";
import type { Prisma, Shipment } from "@prisma/client";
import { getCourierProvider, MANUAL_COURIER_CODE } from "./index.js";
import type { PublicShipment, ShipmentFields } from "./courier.types.js";

/**
 * Spec 055 §4 — all shipment reads and writes go through this service.
 * A transaction client is accepted so a shipment can be saved atomically with a status change (§5).
 */
export type CourierDb = PrismaClientLike | Prisma.TransactionClient;
type PrismaClientLike = typeof prisma;

/** The newest row is the current shipment; a re-send adds a row (§3). */
export const getCurrentShipment = async (
  db: CourierDb,
  orderId: string,
): Promise<Shipment | null> =>
  db.shipment.findFirst({
    where: { orderId },
    orderBy: { createdAt: "desc" },
  });

/** Only the three customer-safe fields ever leave the service (§5). */
export const toPublicShipment = (shipment: Shipment | null): PublicShipment | null =>
  shipment
    ? {
        courierName: shipment.courierName,
        trackingNumber: shipment.trackingNumber,
        trackingUrl: shipment.trackingUrl,
      }
    : null;

/**
 * Spec 055 §4 — the amount a courier must collect on delivery.
 * Kept on its own so the future booking call does not have to rediscover the rule.
 * "Unpaid" is any non-PAID COD order (PENDING or FAILED).
 */
export const courierCollectAmount = (order: {
  paymentMethod: string;
  paymentStatus: string;
  total: number | { toString(): string };
}): number =>
  order.paymentMethod === "COD" && order.paymentStatus !== "PAID" ? Number(order.total) : 0;

export interface SaveShipmentInput extends ShipmentFields {
  orderId: string;
  /** true = a re-send (new row); otherwise the current row is edited in place. */
  newShipment: boolean;
  createdByStaffId: string | null;
}

/**
 * Saves through the provider registry — no caller writes `Shipment` directly.
 * `Order.trackingNumber` is synced so existing readers of that column keep working (§3).
 */
export const saveShipment = async (db: CourierDb, input: SaveShipmentInput): Promise<Shipment> => {
  const provider = getCourierProvider(MANUAL_COURIER_CODE);
  if (!provider) {
    throw new Error(`Courier provider '${MANUAL_COURIER_CODE}' is not registered`);
  }

  const current = await getCurrentShipment(db, input.orderId);
  const values = {
    courierCode: provider.code,
    courierName: input.courierName,
    trackingNumber: input.trackingNumber,
    trackingUrl: input.trackingUrl ?? null,
    source: "MANUAL" as const,
  };

  const shipment =
    input.newShipment || !current
      ? await db.shipment.create({
          data: {
            orderId: input.orderId,
            createdByStaffId: input.createdByStaffId,
            ...values,
          },
        })
      : await db.shipment.update({ where: { id: current.id }, data: values });

  await db.order.update({
    where: { id: input.orderId },
    data: { trackingNumber: shipment.trackingNumber },
  });

  return shipment;
};

/** Distinct names already used by staff, for the admin datalist (frontend 052 §1). */
export const listCourierNames = async (db: CourierDb = prisma): Promise<string[]> => {
  const rows = await db.shipment.findMany({
    select: { courierName: true },
    distinct: ["courierName"],
    orderBy: { courierName: "asc" },
    take: 100,
  });
  return rows.map((row) => row.courierName);
};
