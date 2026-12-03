/**
 * Keeps `Product.currentPrice` right after catalogue writes (spec 057 §7.4).
 *
 * A product's price, categories or brand, or a category or brand itself, can change which sale reaches it. After
 * a successful write to those, the listing prices are refreshed once, a couple of seconds later, so a bulk edit of
 * many products causes one refresh. Deal, campaign and deal-switch writes refresh directly (deal-change.service).
 */
import type { NextFunction, Request, Response } from "express";
import { refreshListingPricesSafely } from "@services/listing-price.service.js";

const DEBOUNCE_MS = 2_000;
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const WATCHED = /^\/(admin\/)?(products|categories|brands|variants)(\/|$)/;

let pending: NodeJS.Timeout | null = null;

export const scheduleListingPriceRefresh = (reason: string): void => {
  if (pending) clearTimeout(pending);
  pending = setTimeout(() => {
    pending = null;
    void refreshListingPricesSafely(reason);
  }, DEBOUNCE_MS);
  pending.unref();
};

export const refreshListingPricesOnWrite =
  (apiPrefix: string) =>
  (req: Request, res: Response, next: NextFunction): void => {
    const path = (req.originalUrl.split("?")[0] ?? "").slice(apiPrefix.length);
    if (
      !READ_METHODS.has(req.method) &&
      req.originalUrl.startsWith(apiPrefix) &&
      WATCHED.test(path)
    ) {
      res.on("finish", () => {
        if (res.statusCode < 400) scheduleListingPriceRefresh(`${req.method} ${path}`);
      });
    }
    next();
  };
