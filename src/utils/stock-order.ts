/**
 * Lines in the one order in which every order and cancellation touches the stock rows (spec 071 §5). Two that hold the
 * same products in another order would each wait for a row the other has, and the database then refuses one of them.
 */
export const inStockOrder = <T extends { productId: string; variantId?: string | null }>(
  items: T[],
): T[] => {
  const row = (item: T) => (item.variantId ? `v:${item.variantId}` : `p:${item.productId}`);
  return [...items].sort((a, b) => (row(a) < row(b) ? -1 : row(a) > row(b) ? 1 : 0));
};
