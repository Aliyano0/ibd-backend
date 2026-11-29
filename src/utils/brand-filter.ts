/** Spec 052 §5: `?brand=dollar,piano`. */

/** How many brands one request may filter by (spec 052 §7). */
export const MAX_BRAND_FILTERS = 20;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The selected slugs, lower-cased, de-duplicated and sorted, so one selection has one cache key.
 * `null` means no brand filter. An empty list means a filter nothing can match: a caller who asked for
 * something unreadable must not be given every product.
 */
export const parseBrandSlugs = (value: unknown): string[] | null => {
  if (typeof value !== "string" || value.trim() === "") return null;
  const slugs = value
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => SLUG.test(part));
  return [...new Set(slugs)].sort().slice(0, MAX_BRAND_FILTERS);
};
