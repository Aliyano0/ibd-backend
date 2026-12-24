import type { Prisma } from "@prisma/client";
import { inStockOrder } from "@utils/stock-order.js";

/**
 * Restocking (Spec 041 §9.2, extracted from `order.service.cancelOrder`).
 *
 * Two callers now release stock — order cancellation and the abandoned-order
 * sweep — and a second inline copy of this loop would eventually drift. The
 * *idempotency* guard is deliberately **not** here: it belongs to the caller as a
 * conditional state transition (`updateMany({ where: { paymentStatus: 'PENDING' } })`),
 * because "have we already restocked?" is answerable only from the state change
 * that gated this call. Restocking without that guard is how stock gets
 * double-released when two workers process the same notification.
 *
 * Must be called inside a transaction that already performed the conditional
 * transition, so a rollback undoes both together.
 */
export const restockOrderItems = async (
  tx: Prisma.TransactionClient,
  items: Array<{ productId: string; variantId?: string | null; quantity: number }>,
): Promise<number> => {
  let restored = 0;

  for (const item of inStockOrder(items)) {
    if (item.variantId) {
      await tx.productVariant.update({
        where: { id: item.variantId },
        data: { stockQuantity: { increment: item.quantity } },
      });
    } else {
      await tx.product.update({
        where: { id: item.productId },
        data: { stockQuantity: { increment: item.quantity } },
      });
    }
    restored += 1;
  }

  return restored;
};
