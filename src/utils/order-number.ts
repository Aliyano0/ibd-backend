import { randomInt } from "node:crypto";

/**
 * Customer-facing order numbers (spec 046): `IBD-QK418` = prefix + two letters + three digits.
 *
 * - Random (not a counter), so the number does not reveal how many orders the shop gets.
 * - The letters I and O are never used — they are mistaken for 1 and 0 when read aloud on WhatsApp.
 *   24 × 24 × 1,000 = 576,000 possible codes.
 * - It is a *display* number only. The long unguessable `Order.orderNumber` (cuid) stays the
 *   secret reference used in email links and payment proofs.
 */
export const DISPLAY_NUMBER_PREFIX = "IBD-";
export const DISPLAY_NUMBER_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

const DISPLAY_NUMBER_PATTERN = /^(?:IBD-?)?([A-HJ-NP-Z]{2})(\d{3})$/;
/** Old-style references (cuid) still work for orders placed before short numbers existed. */
const LEGACY_REFERENCE_PATTERN = /^c[a-z0-9]{20,32}$/;

export const generateDisplayNumber = (): string => {
  const letter = () => DISPLAY_NUMBER_LETTERS[randomInt(DISPLAY_NUMBER_LETTERS.length)];
  const digits = String(randomInt(1000)).padStart(3, "0");
  return `${DISPLAY_NUMBER_PREFIX}${letter()}${letter()}${digits}`;
};

/**
 * Canonical `IBD-AB123` for anything a customer might type (`ibd-ab123`, `#AB123`, `ab 123`),
 * or `null` when the input is not a short order number.
 */
export const normalizeDisplayNumber = (input: string): string | null => {
  const compact = input
    .trim()
    .replace(/^#/, "")
    .replace(/[\s-]+/g, "")
    .toUpperCase();
  const match = DISPLAY_NUMBER_PATTERN.exec(compact);
  return match ? `${DISPLAY_NUMBER_PREFIX}${match[1]}${match[2]}` : null;
};

export const isLegacyOrderReference = (input: string): boolean =>
  LEGACY_REFERENCE_PATTERN.test(input.trim());

/** What a person should see/hear for an order: the short number, or the old reference for pre-migration rows. */
export const humanOrderNumber = (order: {
  displayNumber?: string | null;
  orderNumber: string;
}): string => order.displayNumber || order.orderNumber;

type DisplayNumberLookup = {
  order: {
    findUnique: (args: {
      where: { displayNumber: string };
      select: { id: true };
    }) => Promise<{ id: string } | null>;
  };
};

/** A code nobody has used yet. The unique index is the real guarantee; this just avoids the retry in 99.99…% of cases. */
export const generateUniqueDisplayNumber = async (
  client: DisplayNumberLookup,
  maxAttempts = 10,
): Promise<{ code: string; attempts: number }> => {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const code = generateDisplayNumber();
    const taken = await client.order.findUnique({
      where: { displayNumber: code },
      select: { id: true },
    });
    if (!taken) return { code, attempts: attempt };
  }
  throw new Error("Could not generate a unique order number");
};
