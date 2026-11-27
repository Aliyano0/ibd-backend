/**
 * Spec 052 §3: what is stored for a brand name, what makes two names "the same", and the slug used in shared links.
 */

/** Trimmed and single-spaced, with control and invisible characters removed. */
export const cleanBrandName = (name: string): string =>
  name
    .replace(/\s+/g, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/ {2,}/g, " ")
    .trim();

/** The unique key: "Dollar", "dollar " and a full-width "Ｄｏｌｌａｒ" are one brand. */
export const brandNameKey = (name: string): string =>
  cleanBrandName(name).normalize("NFKC").toLowerCase();

/** Plain Latin text for a slug. Trademark signs go first: normalisation would turn "™" into the letters "TM". */
const toLatin = (name: string): string =>
  cleanBrandName(name)
    .replace(/[®™©℠]/g, "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

/** A name needs at least one English letter or digit, or it cannot have a slug. */
export const canMakeBrandSlug = (name: string): boolean => /[a-z0-9]/.test(toLatin(name));

export const brandSlug = (name: string): string =>
  toLatin(name)
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
