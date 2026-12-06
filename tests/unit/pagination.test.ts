/** Spec 061 B6: one `pagination` object for the list answers, in the key order they have always had. */
import { generatePaginationMeta } from "@utils/pagination.js";

describe("pagination answer", () => {
  it("keeps the order total, page, limit, totalPages", () => {
    expect(JSON.stringify(generatePaginationMeta(2, 10, 41))).toBe(
      '{"total":41,"page":2,"limit":10,"totalPages":5}',
    );
  });

  it.each([
    [0, 0],
    [1, 1],
    [20, 2],
  ])("counts the pages for %i rows", (total, totalPages) => {
    expect(generatePaginationMeta(1, 10, total).totalPages).toBe(totalPages);
  });
});
