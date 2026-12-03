/**
 * Kit maths (spec 057 §6): pure functions, no database.
 *
 * - `splitKitPrice`: in an order each part is its own line, and the kit price is split over the parts in proportion
 *   to their regular prices so the lines add up to the kit price **exactly**, to the paisa.
 * - `kitAvailableQuantity`: a kit's stock is its tightest part.
 */

export const toPaisa = (rupees: number): number => Math.round(rupees * 100);
export const fromPaisa = (paisa: number): number => paisa / 100;

/**
 * Splits `kitPrice` over the parts by their regular totals (price × units of that part, for the whole kit).
 * Returns each part's share in rupees. The shares always add up to exactly `kitPrice`.
 *
 * Largest-remainder method on whole paisa: each part gets the floor of its proportional share, then the paisa
 * left over go, one each, to the parts with the biggest fractional remainder (ties to the earlier part). Done in
 * BigInt because price × weight can pass the safe-integer range. When every weight is zero the split is equal.
 */
export const splitKitPrice = (kitPrice: number, regularTotals: number[]): number[] => {
  if (regularTotals.length === 0) return [];
  const price = BigInt(toPaisa(kitPrice));
  const weights = regularTotals.map((total) => BigInt(Math.max(0, toPaisa(total))));
  const sum = weights.reduce((a, b) => a + b, 0n);
  const effective = sum === 0n ? weights.map(() => 1n) : weights;
  const total = sum === 0n ? BigInt(weights.length) : sum;

  const floors = effective.map((w) => (price * w) / total);
  const remainders = effective.map((w, index) => ({ index, rest: (price * w) % total }));
  let left = price - floors.reduce((a, b) => a + b, 0n);
  remainders.sort((a, b) => (a.rest === b.rest ? a.index - b.index : a.rest > b.rest ? -1 : 1));
  const shares = [...floors];
  for (const { index } of remainders) {
    if (left <= 0n) break;
    shares[index] = shares[index]! + 1n;
    left -= 1n;
  }
  return shares.map((share) => fromPaisa(Number(share)));
};

/** How many whole kits the stock allows: the tightest part (stock ÷ units that part needs per kit, rounded down). */
export const kitAvailableQuantity = (parts: Array<{ quantity: number; stock: number }>): number => {
  if (parts.length === 0) return 0;
  return Math.max(
    0,
    Math.min(...parts.map((part) => Math.floor(part.stock / Math.max(1, part.quantity)))),
  );
};
