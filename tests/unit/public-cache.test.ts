/**
 * Public catalogue cache (spec 050).
 *
 * The storefront's public reads used to query Neon on every request, so steady browsing kept the
 * free-plan compute awake. `cachePublicResponse` answers anonymous GETs from memory and
 * `clearPublicCacheOnWrite` empties that memory after any successful catalogue write.
 *
 * Plain request/response stand-ins are used: no Express app, no database.
 */

import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";
import type { NextFunction, Request, Response } from "express";
import {
  cachePublicResponse,
  clearPublicCacheOnWrite,
  invalidatePublicCache,
  publicCacheSize,
  MAX_ENTRIES,
  __isCatalogueWriteForTests as isCatalogueWrite,
} from "../../src/utils/public-cache.js";
import { cache as innerCache } from "../../src/utils/cache.js";

type FakeRes = Response & { body?: unknown; headers: Record<string, string>; ended: boolean };

const makeReq = (url: string, opts: { method?: string; auth?: string } = {}): Request =>
  ({
    method: opts.method ?? "GET",
    originalUrl: url,
    headers: opts.auth ? { authorization: opts.auth } : {},
  }) as unknown as Request;

const makeRes = (): FakeRes => {
  const res = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    ended: false,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    set(name: string, value: string) {
      res.headers[name] = value;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      res.ended = true;
      return res;
    },
    end() {
      res.ended = true;
      return res;
    },
  };
  return res as unknown as FakeRes;
};

/** Runs the middleware; if it passes the request on, the "handler" answers with `answer`. */
const run = (
  mw: (req: Request, res: Response, next: NextFunction) => void,
  req: Request,
  answer?: { status?: number; body: unknown },
): { res: FakeRes; handlerRan: boolean } => {
  const res = makeRes();
  let handlerRan = false;
  mw(req, res, () => {
    handlerRan = true;
    if (answer) res.status(answer.status ?? 200).json(answer.body);
  });
  return { res, handlerRan };
};

describe("cachePublicResponse", () => {
  beforeEach(() => invalidatePublicCache("test reset"));
  afterEach(() => jest.useRealTimers());

  it("stores an anonymous 200 and serves the next identical request without the handler", () => {
    const mw = cachePublicResponse();
    const first = run(mw, makeReq("/api/v1/categories/tree-view"), { body: { n: 1 } });
    expect(first.handlerRan).toBe(true);
    expect(first.res.headers["X-Cache"]).toBe("MISS");

    const second = run(mw, makeReq("/api/v1/categories/tree-view"), { body: { n: 2 } });
    expect(second.handlerRan).toBe(false);
    expect(second.res.headers["X-Cache"]).toBe("HIT");
    expect(second.res.body).toEqual({ n: 1 });
  });

  it("keys on the full URL, query string included", () => {
    const mw = cachePublicResponse();
    run(mw, makeReq("/api/v1/products?page=1"), { body: "page1" });
    const other = run(mw, makeReq("/api/v1/products?page=2"), { body: "page2" });
    expect(other.handlerRan).toBe(true);
    expect(other.res.body).toBe("page2");
  });

  it("never caches or serves a request that carries Authorization (staff may see hidden items)", () => {
    const mw = cachePublicResponse();
    run(mw, makeReq("/api/v1/products/slug/pen"), { body: "public" });

    const staff = run(mw, makeReq("/api/v1/products/slug/pen", { auth: "Bearer x" }), {
      body: "staff",
    });
    expect(staff.handlerRan).toBe(true);
    expect(staff.res.body).toBe("staff");

    // The staff answer did not replace the public one.
    const visitor = run(mw, makeReq("/api/v1/products/slug/pen"), { body: "unused" });
    expect(visitor.res.body).toBe("public");
  });

  it("does not store error answers", () => {
    const mw = cachePublicResponse();
    run(mw, makeReq("/api/v1/products/slug/missing"), { status: 404, body: "nope" });
    expect(publicCacheSize()).toBe(0);
    const again = run(mw, makeReq("/api/v1/products/slug/missing"), { status: 404, body: "nope" });
    expect(again.handlerRan).toBe(true);
  });

  it("expires an entry after its TTL", () => {
    jest.useFakeTimers({ now: new Date("2026-11-08T00:00:00Z") });
    const mw = cachePublicResponse(60);
    run(mw, makeReq("/api/v1/shipping-methods"), { body: "old" });

    jest.setSystemTime(new Date("2026-11-08T00:00:59Z"));
    expect(run(mw, makeReq("/api/v1/shipping-methods"), { body: "new" }).handlerRan).toBe(false);

    jest.setSystemTime(new Date("2026-11-08T00:01:00Z"));
    const after = run(mw, makeReq("/api/v1/shipping-methods"), { body: "new" });
    expect(after.handlerRan).toBe(true);
    expect(after.res.body).toBe("new");
  });

  it("keeps a null-TTL entry (category tree) until a write clears it", () => {
    jest.useFakeTimers({ now: new Date("2026-11-08T00:00:00Z") });
    const mw = cachePublicResponse(null);
    run(mw, makeReq("/api/v1/categories/tree-view"), { body: "tree" });

    jest.setSystemTime(new Date("2027-11-08T00:00:00Z")); // a year later
    expect(run(mw, makeReq("/api/v1/categories/tree-view"), { body: "x" }).handlerRan).toBe(false);

    invalidatePublicCache("admin edit");
    expect(run(mw, makeReq("/api/v1/categories/tree-view"), { body: "x" }).handlerRan).toBe(true);
  });

  it("caps the number of entries, dropping the oldest first", () => {
    const mw = cachePublicResponse();
    for (let i = 0; i <= MAX_ENTRIES; i += 1) {
      run(mw, makeReq(`/api/v1/products?search=q${i}`), { body: i });
    }
    expect(publicCacheSize()).toBe(MAX_ENTRIES);
    // q0 was the oldest and was dropped; the newest is still served from memory.
    expect(run(mw, makeReq("/api/v1/products?search=q0"), { body: "refetched" }).handlerRan).toBe(
      true,
    );
    expect(
      run(mw, makeReq(`/api/v1/products?search=q${MAX_ENTRIES}`), { body: "x" }).handlerRan,
    ).toBe(false);
  });
});

describe("invalidatePublicCache", () => {
  it("also clears the product and category service caches underneath", () => {
    innerCache.set("products:slug:pen", { stale: true }, 600);
    innerCache.set("categories:list:all", { stale: true }, 600);
    innerCache.set("unrelated:key", "kept", 600);

    invalidatePublicCache("test");

    expect(innerCache.get("products:slug:pen")).toBeNull();
    expect(innerCache.get("categories:list:all")).toBeNull();
    expect(innerCache.get("unrelated:key")).toBe("kept");
  });
});

describe("clearPublicCacheOnWrite", () => {
  const API = "/api/v1";
  const hook = clearPublicCacheOnWrite(API);

  const fill = (): void => {
    invalidatePublicCache("reset");
    run(cachePublicResponse(), makeReq("/api/v1/products/featured"), { body: "cached" });
    expect(publicCacheSize()).toBe(1);
  };

  /** Runs the hook, then the "handler" ends the response with `status`. */
  const write = (method: string, url: string, status: number): { sizeAtEnd: number } => {
    const res = makeRes();
    let sizeAtEnd = -1;
    hook(makeReq(url, { method }), res, () => {
      res.statusCode = status;
      res.end();
      sizeAtEnd = publicCacheSize();
    });
    return { sizeAtEnd };
  };

  it("clears the cache when a catalogue write succeeds, before the response is sent", () => {
    fill();
    const { sizeAtEnd } = write("PUT", "/api/v1/products/p1", 200);
    expect(sizeAtEnd).toBe(0);
  });

  it("clears on admin, order and webhook writes", () => {
    for (const [method, url] of [
      ["PATCH", "/api/v1/admin/features/gift-wrap"],
      ["POST", "/api/v1/orders"],
      ["POST", "/api/v1/webhooks/xpay"],
      ["DELETE", "/api/v1/categories/c1"],
    ] as const) {
      fill();
      write(method, url, 201);
      expect(publicCacheSize()).toBe(0);
    }
  });

  it("keeps the cache when the write failed", () => {
    fill();
    write("PUT", "/api/v1/products/p1", 400);
    expect(publicCacheSize()).toBe(1);
  });

  it("keeps the cache for reads and for login, cart, profile and draft writes", () => {
    fill();
    write("GET", "/api/v1/products", 200);
    write("POST", "/api/v1/auth/refresh", 200);
    write("POST", "/api/v1/cart/items", 200);
    write("PUT", "/api/v1/users/profile", 200);
    write("POST", "/api/v1/orders/draft", 200);
    write("POST", "/api/v1/orders/track", 200);
    write("POST", "/api/v1/inquiries", 201);
    expect(publicCacheSize()).toBe(1);
  });

  it("keeps the cache for review links: opening one, sending a review with it, and making one (spec 072)", () => {
    for (const path of [
      "/review-invites/lookup",
      "/review-invites/reviews",
      "/admin/review-links",
      "/admin/review-links/abc",
      "/admin/orders/abc/review-link",
    ]) {
      expect([path, isCatalogueWrite("POST", `/api/v1${path}`, API)]).toEqual([path, false]);
    }
    // Approving a review and changing an order do change what the shop shows
    expect(isCatalogueWrite("PUT", "/api/v1/admin/reviews/abc/status", API)).toBe(true);
    expect(isCatalogueWrite("PUT", "/api/v1/admin/orders/abc/status", API)).toBe(true);
  });

  it("matches prefixes on whole path segments only", () => {
    expect(isCatalogueWrite("POST", "/api/v1/orders/draft", API)).toBe(false);
    expect(isCatalogueWrite("POST", "/api/v1/orders/drafty", API)).toBe(true);
    expect(isCatalogueWrite("POST", "/api/v1/cart", API)).toBe(false);
    expect(isCatalogueWrite("POST", "/api/v1/cartography", API)).toBe(true);
    expect(isCatalogueWrite("POST", "/metrics", API)).toBe(false); // outside the API
  });
});
