/**
 * What counts as a sale, and the order filters shared by the dashboard, the order list and the reports (spec 064), so
 * the same words always mean the same orders.
 */
import type { OrderStatus, PaymentMethod, PaymentStatus, Prisma } from "@prisma/client";

/** Orders whose total is revenue: not yet approved, rejected, cancelled and refunded orders are left out. */
export const REVENUE_STATUSES = ["DELIVERED", "PROCESSING", "SHIPPED", "CONFIRMED"] as const;

export const isRevenueStatus = (status: OrderStatus): boolean =>
  (REVENUE_STATUSES as readonly string[]).includes(status);

/** Orders that will never be paid any more: their payment is not "waiting to be collected" */
const CLOSED_STATUSES = ["CANCELLED", "REFUNDED", "PAYMENT_REJECTED"] as const;

export interface OrderFilter {
  status?: OrderStatus | undefined;
  paymentMethod?: PaymentMethod | undefined;
  /** `collected`: the money is in. `uncollected`: still to come, on an order that is not closed. */
  payment?: "collected" | "uncollected" | undefined;
}

export const isCollected = (paymentStatus: PaymentStatus): boolean => paymentStatus === "PAID";

export const orderFilterWhere = ({
  status,
  paymentMethod,
  payment,
}: OrderFilter): Prisma.OrderWhereInput => ({
  ...(status ? { status } : {}),
  ...(paymentMethod ? { paymentMethod } : {}),
  ...(payment === "collected" ? { paymentStatus: "PAID" as const } : {}),
  ...(payment === "uncollected"
    ? {
        paymentStatus: { in: ["PENDING" as const, "FAILED" as const] },
        AND: [{ status: { notIn: [...CLOSED_STATUSES] } }],
      }
    : {}),
});

/** The name to show for an order: the account's, else the one typed at checkout, else "Guest". */
export const orderCustomerName = (order: {
  user: { fullName: string | null } | null;
  shippingAddress: unknown;
}): string => {
  if (order.user?.fullName) return order.user.fullName;
  try {
    // Addresses are stored as a JSON string; a row written another way can hold the object itself
    const address = (
      typeof order.shippingAddress === "string"
        ? JSON.parse(order.shippingAddress)
        : order.shippingAddress
    ) as { fullName?: unknown } | null;
    if (typeof address?.fullName === "string" && address.fullName.trim()) return address.fullName;
  } catch {
    // Unreadable address: the order is still listed
  }
  return "Guest";
};
