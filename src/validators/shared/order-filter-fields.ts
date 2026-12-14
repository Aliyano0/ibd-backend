import { z } from "zod";

/** Order filters of the dashboard, the order list and the sales report (spec 064); see `order-filters.ts`. */
export const orderFilterFields = {
  status: z
    .enum([
      "PENDING",
      "CONFIRMED",
      "PROCESSING",
      "SHIPPED",
      "DELIVERED",
      "CANCELLED",
      "REFUNDED",
      "PAYMENT_REJECTED",
    ])
    .optional(),
  paymentMethod: z.enum(["COD", "BANK_TRANSFER", "XPAY_ONLINE"]).optional(),
  payment: z.enum(["collected", "uncollected"]).optional(),
};
