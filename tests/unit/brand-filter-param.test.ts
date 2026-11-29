/** Spec 052 §5 and §7: reading `?brand=`. No database. */
import { MAX_BRAND_FILTERS, parseBrandSlugs } from "../../src/utils/brand-filter.ts";

describe("parseBrandSlugs", () => {
  it.each([undefined, null, "", "   "])("means no brand filter for %j", (value) => {
    expect(parseBrandSlugs(value)).toBeNull();
  });

  it("lower-cases, de-duplicates and sorts, so one selection has one cache key", () => {
    expect(parseBrandSlugs("piano, Dollar,piano,,m-and-g")).toEqual(["dollar", "m-and-g", "piano"]);
  });

  it("is an empty selection, not no filter, when nothing in it is a slug", () => {
    expect(parseBrandSlugs("%%,a b,../x")).toEqual([]);
  });

  it("caps how many brands one request can ask for", () => {
    const many = Array.from({ length: 200 }, (_, i) => `brand-${i}`).join(",");
    expect(parseBrandSlugs(many)).toHaveLength(MAX_BRAND_FILTERS);
    expect(MAX_BRAND_FILTERS).toBe(20);
  });
});
