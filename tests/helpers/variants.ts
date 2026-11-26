import request from "supertest";
import type { Express } from "express";

/** One variant as an admin sees it. Variants are read through their product; there is no single-variant GET route. */
export const findVariant = async (
  app: Express,
  productId: string,
  variantId: string,
  adminToken: string,
): Promise<{ id: string; name: string; isDefault: boolean } | undefined> => {
  const res = await request(app)
    .get(`/api/v1/products/${productId}/variants`)
    .set("Authorization", `Bearer ${adminToken}`)
    .expect(200);
  return res.body.data.variants.find((v: { id: string }) => v.id === variantId);
};
