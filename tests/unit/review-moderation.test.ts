/**
 * Spec 056 §6–§8 — review validators. No database, no mail.
 */
import { describe, it, expect } from "@jest/globals";
import {
  reviewInviteSubmitSchema,
  reviewQuerySchema,
  adminReviewQuerySchema,
  reviewStatusSchema,
} from "@validators/review.validator.js";

const base = {
  token: "dGVzdA",
  productId: "cmx123456789012345678901",
  rating: 5,
  displayName: "Sa",
};

describe("review validation (spec 056)", () => {
  it("refuses angle brackets in title, comment and display name", () => {
    for (const field of ["title", "comment", "displayName"] as const) {
      const value = field === "comment" ? "<script>alert(1)</script>" : "<b>Sara</b>";
      expect(reviewInviteSubmitSchema.safeParse({ ...base, [field]: value }).success).toBe(false);
    }
    expect(reviewInviteSubmitSchema.safeParse({ ...base, title: "Great book" }).success).toBe(true);
  });

  it("requires a 2–40 character display name and a 1–5 rating", () => {
    expect(reviewInviteSubmitSchema.safeParse({ ...base, displayName: "S" }).success).toBe(false);
    expect(reviewInviteSubmitSchema.safeParse({ ...base, rating: 6 }).success).toBe(false);
    expect(reviewInviteSubmitSchema.safeParse({ ...base, displayName: "Sara Khan" }).success).toBe(
      true,
    );
  });

  it("never lets a public query ask for unapproved reviews", () => {
    expect(reviewQuerySchema.safeParse({ isApproved: "false" }).success).toBe(true); // unknown key is dropped
    expect(reviewQuerySchema.parse({ isApproved: "false" })).not.toHaveProperty("isApproved");
    expect(reviewQuerySchema.safeParse({ sortBy: "createdAt" }).success).toBe(true);
    expect(reviewQuerySchema.safeParse({ sortBy: "status" }).success).toBe(false);
  });

  it("accepts admin filters and only valid moderation statuses", () => {
    expect(
      adminReviewQuerySchema.parse({ status: "PENDING", productId: "p1", page: "2" }),
    ).toMatchObject({ status: "PENDING", productId: "p1", page: 2 });
    expect(reviewStatusSchema.safeParse({ status: "REJECTED" }).success).toBe(true);
    expect(reviewStatusSchema.safeParse({ status: "PENDING" }).success).toBe(false);
  });
});
