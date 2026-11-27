import { z } from "zod";

/**
 * Gift wrap "still to do" (spec 047): a wrapped-gift line not yet marked wrapped, on an order that is still to be
 * sent out. One definition shared by the dashboard count and the admin order list filter, so they always agree.
 */
export const WRAP_TODO_ORDER_STATUSES = ["CONFIRMED", "PROCESSING"] as const;
export const wrapTodoItemWhere = { giftWrap: true, wrappedAt: null } as const;

/** Longest printed gift message (spec 047). */
export const GIFT_MESSAGE_MAX = 120;

/**
 * A gift message is plain text printed on a card: control characters and line breaks become spaces,
 * runs of spaces collapse, and an empty result means "no message". It is never interpreted as markup —
 * the storefront renders it as text and the emails HTML-escape it.
 */
export const cleanGiftMessage = (raw: string | null | undefined): string | null => {
  if (!raw) return null;
  const text = raw
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text ? text.slice(0, GIFT_MESSAGE_MAX) : null;
};

/** Zod field for a gift message: at most 120 characters as typed; cleaned; `null` when empty. */
export const giftMessageSchema = z
  .string()
  .max(GIFT_MESSAGE_MAX, `Gift message can be at most ${GIFT_MESSAGE_MAX} characters`)
  .transform(cleanGiftMessage)
  .nullable()
  .optional();
