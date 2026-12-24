import type { Prisma } from "@prisma/client";

/**
 * Holds a cart until the transaction ends (spec 071 §5). Adding to a cart reads its lines and then writes, and an order
 * reads the cart and then empties it: two of these at once, from two tabs or devices, must take turns.
 */
export const lockCart = async (tx: Prisma.TransactionClient, cartId: string): Promise<void> => {
  await tx.$queryRaw`SELECT "id" FROM "carts" WHERE "id" = ${cartId} FOR UPDATE`;
};
