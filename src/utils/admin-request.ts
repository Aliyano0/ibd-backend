import type { Request } from 'express';

/**
 * True when the request carries a valid **admin** access token.
 *
 * Public read endpoints use this to decide whether to reveal inactive (soft-deleted / hidden)
 * products, variants and categories. The route must run `optionalAuthenticate` first, which sets
 * `req.user` for a valid token and leaves it unset otherwise — an invalid or missing token simply
 * means "visitor", never an error.
 */
export const isAdminRequest = (req: Request): boolean => req.user?.role === 'ADMIN';

/**
 * True for an ADMIN **or MODERATOR** token — staff who may *see* inactive items and any customer's order
 * (read access), without the right to change the catalogue or settings (spec 048).
 */
export const isStaffRequest = (req: Request): boolean =>
  req.user?.role === 'ADMIN' || req.user?.role === 'MODERATOR';
