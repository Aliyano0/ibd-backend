/**
 * Starting and ending on time (spec 057 §7.3).
 *
 * A sale that starts or ends by the clock causes no write, so nothing would clear the caches. This works out the next
 * moment any deal or campaign starts or ends (a "boundary"). At that moment it clears the API cache, refreshes
 * the listing prices and calls the storefront's signed cache-clearing address.
 *
 * - The next boundary is found with a database query only at startup and after a deal change. The timers
 *   in between only compare the clock with that remembered time, so an idle shop never wakes the database.
 * - The last boundary handled is saved (`deals.last_boundary`), so a restart catches up on what it missed.
 * - Start is included in a window and end is not, so both are boundaries.
 */
import { prisma } from "@config/database.js";
import { refreshListingPricesSafely } from "@services/listing-price.service.js";
import { invalidatePublicCache } from "@utils/public-cache.js";
import { invalidateProductCache } from "@utils/cache.js";
import { notifyStorefrontCatalogChanged } from "@utils/storefront-revalidate.js";
import logger from "@utils/logger.js";

export const LAST_BOUNDARY_KEY = "deals.last_boundary";
/** Longest single timer: setTimeout cannot count past about 24.8 days. */
const MAX_TIMER_MS = 6 * 60 * 60 * 1000;
const SAFETY_CHECK_MS = 5 * 60 * 1000;
/** A fraction of a second past the boundary, so "now" is on the right side of it. */
const SLACK_MS = 250;

let started = false;
let nextBoundaryAt: number | null = null;
let timer: NodeJS.Timeout | null = null;
let safety: NodeJS.Timeout | null = null;
let running = false;

const readLast = async (): Promise<Date | null> => {
  const row = await prisma.storeSetting.findUnique({ where: { key: LAST_BOUNDARY_KEY } });
  const date = row ? new Date(row.value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

const writeLast = async (at: Date): Promise<void> => {
  const value = at.toISOString();
  await prisma.storeSetting.upsert({
    where: { key: LAST_BOUNDARY_KEY },
    create: { key: LAST_BOUNDARY_KEY, value },
    update: { value },
  });
};

/** The earliest start or end after `after` among deals and campaigns that are on and not archived. */
export const findNextBoundary = async (after: Date): Promise<Date | null> => {
  const where = { isActive: true, archivedAt: null };
  const select = { startsAt: true, endsAt: true };
  const [sales, campaigns, quantityDeals, spendDeals, kits] = await Promise.all([
    prisma.sale.findMany({ where, select }),
    prisma.campaign.findMany({ where, select }),
    prisma.quantityDeal.findMany({ where, select }),
    prisma.spendDeal.findMany({ where, select }),
    // A kit's window is optional: an empty start or end is simply no boundary.
    prisma.kit.findMany({ where, select }),
  ]);
  let next: Date | null = null;
  for (const item of [...sales, ...campaigns, ...quantityDeals, ...spendDeals, ...kits]) {
    for (const at of [item.startsAt, item.endsAt]) {
      if (at && at > after && (!next || at < next)) next = at;
    }
  }
  return next;
};

/** Does everything a boundary needs. Exported for tests; the scheduler is the only caller in production. */
export const handleBoundary = async (now: Date): Promise<void> => {
  invalidatePublicCache("deal boundary");
  invalidateProductCache();
  await refreshListingPricesSafely("boundary");
  const told = await notifyStorefrontCatalogChanged();
  if (!told) {
    // One retry a minute later; the storefront clears its own cache within a day regardless.
    const retry = setTimeout(() => void notifyStorefrontCatalogChanged(), 60_000);
    retry.unref();
  }
  await writeLast(now);
};

/**
 * Handles every boundary between the last one handled and `now`, once. Returns whether there was one.
 * With nothing recorded yet it records `now` and handles nothing, since nothing was missed.
 */
export const handleDueBoundaries = async (now: Date = new Date()): Promise<boolean> => {
  const last = await readLast();
  if (!last) {
    await writeLast(now);
    return false;
  }
  const due = await findNextBoundary(last);
  if (!due || due > now) return false;
  logger.info("[Deals] Deal boundary reached", { boundary: due.toISOString() });
  await handleBoundary(now);
  return true;
};

const clearTimers = () => {
  if (timer) clearTimeout(timer);
  timer = null;
};

const arm = () => {
  clearTimers();
  if (nextBoundaryAt === null) return;
  const wait = Math.min(Math.max(nextBoundaryAt - Date.now() + SLACK_MS, 0), MAX_TIMER_MS);
  timer = setTimeout(() => void fire(), wait);
  timer.unref();
};

const fire = async (): Promise<void> => {
  if (running) return;
  if (nextBoundaryAt !== null && Date.now() < nextBoundaryAt) {
    arm(); // woke early (long gap split into shorter timers)
    return;
  }
  running = true;
  try {
    await handleDueBoundaries();
  } catch (error) {
    logger.error("[Deals] Boundary handling failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    running = false;
  }
  await rescheduleDealBoundary();
};

/**
 * Works out the next boundary again and sets the timer. Called at startup and after every deal change. Does
 * nothing until the scheduler has started, so tests and a jobs-off process stay quiet.
 */
export const rescheduleDealBoundary = async (): Promise<void> => {
  if (!started) return;
  try {
    const last = (await readLast()) ?? new Date();
    const next = await findNextBoundary(last);
    nextBoundaryAt = next ? next.getTime() : null;
    if (next && next.getTime() <= Date.now()) {
      void fire();
      return;
    }
    arm();
  } catch (error) {
    logger.error("[Deals] Could not work out the next deal boundary", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

/** Catches up on boundaries missed while the API was down, then waits for the next. Safe to call twice. */
export const startDealBoundaryScheduler = async (): Promise<void> => {
  if (started) return;
  started = true;
  try {
    await handleDueBoundaries();
  } catch (error) {
    logger.error("[Deals] Boundary catch-up failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  await rescheduleDealBoundary();
  // Compares the clock with the remembered time only. It never queries the database.
  safety = setInterval(() => {
    if (nextBoundaryAt !== null && Date.now() >= nextBoundaryAt) void fire();
  }, SAFETY_CHECK_MS);
  safety.unref();
};

export const stopDealBoundaryScheduler = (): void => {
  started = false;
  nextBoundaryAt = null;
  clearTimers();
  if (safety) clearInterval(safety);
  safety = null;
};
