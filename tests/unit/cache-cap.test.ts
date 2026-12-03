/**
 * Spec 059 (full-app test campaign): the in-memory product cache is bounded.
 *
 * Its keys include the visitor's query string, so each distinct `minPrice`/`search`/`page` made a new entry that
 * lived for the whole TTL. The load test grew the API by ~760 MB from 2,500 anonymous requests in 30 seconds.
 */
import { describe, expect, it } from "@jest/globals";
import { MAX_CACHE_ENTRIES, cache, createCache } from "../../src/utils/cache.js";

describe("SimpleCache cap (spec 059)", () => {
  it("never holds more than its cap and drops the oldest entry first", () => {
    const small = createCache(3);
    small.set("a", 1);
    small.set("b", 2);
    small.set("c", 3);
    small.set("d", 4);

    expect(small.getStats().total).toBe(3);
    expect(small.get("a")).toBeNull();
    expect(small.get("b")).toBe(2);
    expect(small.get("d")).toBe(4);
  });

  it("rewriting a key refreshes it instead of evicting it next", () => {
    const small = createCache(2);
    small.set("a", 1);
    small.set("b", 2);
    small.set("a", 10); // a is now the newest
    small.set("c", 3); // evicts b, not a

    expect(small.get("a")).toBe(10);
    expect(small.get("b")).toBeNull();
    expect(small.get("c")).toBe(3);
  });

  it("the shared cache is capped at MAX_CACHE_ENTRIES under a flood of distinct keys", () => {
    cache.clear();
    for (let i = 0; i < MAX_CACHE_ENTRIES * 3; i += 1) {
      cache.set(`products:list:minPrice=${i}`, { products: [], i });
    }
    expect(cache.getStats().total).toBe(MAX_CACHE_ENTRIES);
    expect(cache.get(`products:list:minPrice=${MAX_CACHE_ENTRIES * 3 - 1}`)).not.toBeNull();
    cache.clear();
  });
});
