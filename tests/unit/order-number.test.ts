import { describe, it, expect, jest } from "@jest/globals";
import {
  generateDisplayNumber,
  normalizeDisplayNumber,
  isLegacyOrderReference,
  humanOrderNumber,
  generateUniqueDisplayNumber,
  DISPLAY_NUMBER_LETTERS,
} from "@utils/order-number.js";

type FindOrder = () => Promise<{ id: string } | null>;
/** Only the one lookup the generator makes. */
const fakeDb = (findUnique: unknown) =>
  ({ order: { findUnique } }) as Parameters<typeof generateUniqueDisplayNumber>[0];

describe("generateDisplayNumber", () => {
  it("has the shape IBD-AB123", () => {
    for (let i = 0; i < 500; i++)
      expect(generateDisplayNumber()).toMatch(/^IBD-[A-HJ-NP-Z]{2}\d{3}$/);
  });

  it("never uses the look-alike letters I and O", () => {
    expect(DISPLAY_NUMBER_LETTERS).toHaveLength(24);
    expect(DISPLAY_NUMBER_LETTERS).not.toMatch(/[IO]/);
    for (let i = 0; i < 2000; i++) expect(generateDisplayNumber().slice(4, 6)).not.toMatch(/[IO]/);
  });

  it("is random, not a counter", () => {
    const seen = new Set(Array.from({ length: 200 }, generateDisplayNumber));
    expect(seen.size).toBeGreaterThan(190);
  });
});

describe("normalizeDisplayNumber", () => {
  it.each([
    ["IBD-QK418", "IBD-QK418"],
    ["ibd-qk418", "IBD-QK418"],
    ["  #qk418 ", "IBD-QK418"],
    ["QK 418", "IBD-QK418"],
    ["IBDQK418", "IBD-QK418"],
  ])("accepts %s", (input, expected) => expect(normalizeDisplayNumber(input)).toBe(expected));

  it.each([
    "",
    "IBD-QK41",
    "IBD-QK4188",
    "IBD-IO418",
    "IBD-Q1418",
    "cmuoxklji0002p6zpqjka76ee",
    "IBD-QK418; DROP",
  ])("rejects %j", (input) => expect(normalizeDisplayNumber(input)).toBeNull());
});

describe("isLegacyOrderReference", () => {
  it("recognises cuid references of orders placed before short numbers", () => {
    expect(isLegacyOrderReference("cmuoxklji0002p6zpqjka76ee")).toBe(true);
    expect(isLegacyOrderReference("IBD-QK418")).toBe(false);
  });
});

describe("humanOrderNumber", () => {
  it("prefers the short number and falls back to the old reference", () => {
    expect(humanOrderNumber({ displayNumber: "IBD-QK418", orderNumber: "cmux" })).toBe("IBD-QK418");
    expect(humanOrderNumber({ displayNumber: null, orderNumber: "cmux" })).toBe("cmux");
  });
});

describe("generateUniqueDisplayNumber", () => {
  it("draws again when a code is already taken", async () => {
    const findUnique = jest
      .fn<FindOrder>()
      .mockResolvedValueOnce({ id: "x" })
      .mockResolvedValueOnce({ id: "y" })
      .mockResolvedValue(null);
    const { code, attempts } = await generateUniqueDisplayNumber(fakeDb(findUnique));
    expect(attempts).toBe(3);
    expect(code).toMatch(/^IBD-/);
  });

  it("gives up with an error after too many collisions", async () => {
    const findUnique = jest.fn<FindOrder>().mockResolvedValue({ id: "x" });
    await expect(generateUniqueDisplayNumber(fakeDb(findUnique), 3)).rejects.toThrow(
      "unique order number",
    );
  });
});
