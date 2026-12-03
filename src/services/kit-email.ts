/**
 * Kits in emails (spec 057 §6): an order stores one line per kit part, but every email shows the kit once,
 * "Back to School Kit × 2", with its parts listed under it and the kit price. One helper, used by every order email
 * (receipt, admin notice, pending verification, manual-order notices), so they cannot differ.
 */
import { toPaisa } from "@services/kit-pricing.js";

export interface KitLineLike {
  productName: string;
  variantName: string | null;
  quantity: number;
  unitPrice: unknown;
  totalPrice: unknown;
  kitGroupId?: string | null | undefined;
  kitName?: string | null | undefined;
  kitQuantity?: number | null | undefined;
  sku?: string | undefined;
}

/**
 * Replaces each kit's part lines with one line at the first part's position: the kit's name, how many kits, the parts
 * as the variant text, and the sum of the parts' totals (the kit price × quantity). Other lines pass through.
 */
export const collapseKitLines = <T extends KitLineLike>(items: T[]): T[] => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    if (!item.kitGroupId) continue;
    const parts = groups.get(item.kitGroupId) ?? [];
    parts.push(item);
    groups.set(item.kitGroupId, parts);
  }
  if (groups.size === 0) return items;

  const done = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    const groupId = item.kitGroupId;
    if (!groupId) {
      result.push(item);
      continue;
    }
    if (done.has(groupId)) continue;
    done.add(groupId);

    const parts = groups.get(groupId) ?? [item];
    const kits = Math.max(1, item.kitQuantity ?? 1);
    const totalPaisa = parts.reduce((sum, part) => sum + toPaisa(Number(part.totalPrice)), 0);
    const total = totalPaisa / 100;
    const summary = parts
      .map((part) => {
        const perKit = Math.max(1, Math.round(part.quantity / kits));
        const label = part.variantName
          ? `${part.productName} (${part.variantName})`
          : part.productName;
        return `${label} × ${perKit}`;
      })
      .join(", ");
    const skus = parts
      .map((part) => part.sku)
      .filter((sku): sku is string => typeof sku === "string" && sku.length > 0)
      .join(", ");

    result.push({
      ...item,
      productName: item.kitName ?? item.productName,
      variantName: summary,
      quantity: kits,
      unitPrice: Math.round((total / kits) * 100) / 100,
      totalPrice: total,
      ...(item.sku !== undefined ? { sku: skus } : {}),
      variantAttributes: null,
      giftWrap: false,
      giftWrapFee: 0,
      giftMessage: null,
    });
  }
  return result;
};
