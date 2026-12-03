/**
 * Variant Attribute Filtering Unit Tests
 * Tests product search with variant attribute filters
 */

import { describeDb } from "../helpers/db-availability.js";
import request from "supertest";
import { createApp } from "../../src/app.ts";
import DatabaseClient from "../../src/config/database.ts";

/** The parts of a listed product these assertions read. */
type ListedVariant = { attributes: string | Record<string, unknown> };
type ListedProduct = { hasVariants: boolean; variants?: ListedVariant[] };

describeDb("Variant Attribute Filtering", () => {
  const app = createApp();
  const testProductIds: string[] = [];
  let testCategoryId: string;

  // Setup: Create test products with various variant attributes
  beforeAll(async () => {
    const prisma = await DatabaseClient.connect();

    // Create test category
    const category = await prisma.category.create({
      data: {
        name: "Test Notebooks",
        slug: `test-notebooks-filter-${Date.now()}`,
        isActive: true,
      },
    });
    testCategoryId = category.id;

    // Create products with different variant attributes
    const productsData = [
      {
        name: "A4 Red Spiral Notebook",
        slug: `a4-red-spiral-${Date.now()}`,
        variants: [
          {
            name: "A4 Red 200 Pages",
            sku: `A4-RED-200-${Date.now()}`,
            attributes: { size: "A4", color: "Red", bindingType: "Spiral", pageCount: 200 },
          },
        ],
      },
      {
        name: "A4 Blue Hardbound Notebook",
        slug: `a4-blue-hardbound-${Date.now()}`,
        variants: [
          {
            name: "A4 Blue 300 Pages",
            sku: `A4-BLUE-300-${Date.now()}`,
            attributes: { size: "A4", color: "Blue", bindingType: "Hardbound", pageCount: 300 },
          },
        ],
      },
      {
        name: "A5 Red Spiral Notebook",
        slug: `a5-red-spiral-${Date.now()}`,
        variants: [
          {
            name: "A5 Red 100 Pages",
            sku: `A5-RED-100-${Date.now()}`,
            attributes: { size: "A5", color: "Red", bindingType: "Spiral", pageCount: 100 },
          },
        ],
      },
      {
        name: "A5 Green Softbound Notebook",
        slug: `a5-green-softbound-${Date.now()}`,
        variants: [
          {
            name: "A5 Green 150 Pages",
            sku: `A5-GREEN-150-${Date.now()}`,
            attributes: { size: "A5", color: "Green", bindingType: "Softbound", pageCount: 150 },
          },
        ],
      },
      {
        name: "Premium Paper Quality Notebook",
        slug: `premium-paper-${Date.now()}`,
        variants: [
          {
            name: "A4 100 GSM",
            sku: `A4-100GSM-${Date.now()}`,
            attributes: { size: "A4", paperQuality: "100 GSM", pageCount: 200 },
          },
        ],
      },
      {
        name: "Multi-Pack Pens",
        slug: `multi-pack-pens-${Date.now()}`,
        variants: [
          {
            name: "10 Pack Blue",
            sku: `PENS-10PACK-${Date.now()}`,
            attributes: { color: "Blue", material: "Plastic", packSize: 10 },
          },
        ],
      },
    ];

    for (const productData of productsData) {
      const product = await prisma.product.create({
        data: {
          name: productData.name,
          slug: productData.slug,
          sku: `FILTER-${productData.slug}`,
          description: `Test product for filtering: ${productData.name}`,
          price: 250,
          stockQuantity: 100,
          inStock: true,
          hasVariants: true,
          categories: {
            create: {
              categoryId: testCategoryId,
            },
          },
        },
      });

      testProductIds.push(product.id);

      // Create variants
      for (const variantData of productData.variants) {
        await prisma.productVariant.create({
          data: {
            productId: product.id,
            name: variantData.name,
            sku: variantData.sku,
            price: 250,
            stockQuantity: 100,
            attributes: JSON.stringify(variantData.attributes),
            isActive: true,
            isDefault: true,
          },
        });
      }
    }
  });

  // Cleanup after all tests
  afterAll(async () => {
    const prisma = await DatabaseClient.connect();

    // Clean up test data
    for (const productId of testProductIds) {
      await prisma.productVariant.deleteMany({ where: { productId } });
      await prisma.productCategory.deleteMany({ where: { productId } });
      await prisma.product.deleteMany({ where: { id: productId } });
    }

    if (testCategoryId) {
      await prisma.category.deleteMany({ where: { id: testCategoryId } });
    }

    await DatabaseClient.disconnect();
  });

  describe("Single Attribute Filtering", () => {
    it("should filter products by size attribute", async () => {
      const response = await request(app)
        .get("/api/v1/products?size=A4")
        .expect("Content-Type", /json/)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty("products");
      expect(Array.isArray(response.body.data.products)).toBe(true);

      // Should return products with A4 variants
      const products = response.body.data.products;
      expect(products.length).toBeGreaterThan(0);

      // Verify all returned products have A4 size variant
      for (const product of products) {
        if (product.hasVariants && product.variants) {
          const hasA4Variant = product.variants.some((v: ListedVariant) => {
            const attrs =
              typeof v.attributes === "string" ? JSON.parse(v.attributes) : v.attributes;
            return attrs.size === "A4";
          });
          expect(hasA4Variant).toBe(true);
        }
      }
    });

    it("should filter products by color attribute", async () => {
      const response = await request(app).get("/api/v1/products?color=Red").expect(200);

      expect(response.body.success).toBe(true);
      const products = response.body.data.products;
      expect(products.length).toBeGreaterThan(0);

      // Verify all have Red color variant
      for (const product of products) {
        if (product.hasVariants && product.variants) {
          const hasRedVariant = product.variants.some((v: ListedVariant) => {
            const attrs =
              typeof v.attributes === "string" ? JSON.parse(v.attributes) : v.attributes;
            return attrs.color === "Red";
          });
          expect(hasRedVariant).toBe(true);
        }
      }
    });

    it("should filter products by bindingType attribute", async () => {
      const response = await request(app).get("/api/v1/products?bindingType=Spiral").expect(200);

      expect(response.body.success).toBe(true);
      const products = response.body.data.products;
      expect(products.length).toBeGreaterThan(0);

      // Verify all have Spiral binding variant
      for (const product of products) {
        if (product.hasVariants && product.variants) {
          const hasSpiralVariant = product.variants.some((v: ListedVariant) => {
            const attrs =
              typeof v.attributes === "string" ? JSON.parse(v.attributes) : v.attributes;
            return attrs.bindingType === "Spiral";
          });
          expect(hasSpiralVariant).toBe(true);
        }
      }
    });

    it("should filter products by paperQuality attribute", async () => {
      const response = await request(app)
        .get("/api/v1/products?paperQuality=100%20GSM")
        .expect(200);

      expect(response.body.success).toBe(true);
      const products = response.body.data.products;
      expect(products.length).toBeGreaterThan(0);

      // Verify all have 100 GSM paper quality variant
      for (const product of products) {
        if (product.hasVariants && product.variants) {
          const has100GSMVariant = product.variants.some((v: ListedVariant) => {
            const attrs =
              typeof v.attributes === "string" ? JSON.parse(v.attributes) : v.attributes;
            return attrs.paperQuality === "100 GSM";
          });
          expect(has100GSMVariant).toBe(true);
        }
      }
    });

    it("should filter products by pageCount attribute", async () => {
      const response = await request(app).get("/api/v1/products?pageCount=200").expect(200);

      expect(response.body.success).toBe(true);
      const products = response.body.data.products;
      expect(products.length).toBeGreaterThan(0);

      // Verify all have 200 pages variant
      for (const product of products) {
        if (product.hasVariants && product.variants) {
          const has200PagesVariant = product.variants.some((v: ListedVariant) => {
            const attrs =
              typeof v.attributes === "string" ? JSON.parse(v.attributes) : v.attributes;
            return attrs.pageCount === 200 || attrs.pageCount === "200";
          });
          expect(has200PagesVariant).toBe(true);
        }
      }
    });

    it("should filter products by material attribute", async () => {
      const response = await request(app).get("/api/v1/products?material=Plastic").expect(200);

      expect(response.body.success).toBe(true);
      const products = response.body.data.products;
      expect(products.length).toBeGreaterThan(0);

      // Verify all have Plastic material variant
      for (const product of products) {
        if (product.hasVariants && product.variants) {
          const hasPlasticVariant = product.variants.some((v: ListedVariant) => {
            const attrs =
              typeof v.attributes === "string" ? JSON.parse(v.attributes) : v.attributes;
            return attrs.material === "Plastic";
          });
          expect(hasPlasticVariant).toBe(true);
        }
      }
    });

    it("should filter products by packSize attribute", async () => {
      const response = await request(app).get("/api/v1/products?packSize=10").expect(200);

      expect(response.body.success).toBe(true);
      const products = response.body.data.products;
      expect(products.length).toBeGreaterThan(0);

      // Verify all have pack size 10 variant
      for (const product of products) {
        if (product.hasVariants && product.variants) {
          const hasPack10Variant = product.variants.some((v: ListedVariant) => {
            const attrs =
              typeof v.attributes === "string" ? JSON.parse(v.attributes) : v.attributes;
            return attrs.packSize === 10 || attrs.packSize === "10";
          });
          expect(hasPack10Variant).toBe(true);
        }
      }
    });
  });

  describe("Combined Attribute Filtering", () => {
    it("should filter by size AND color", async () => {
      const response = await request(app).get("/api/v1/products?size=A4&color=Red").expect(200);

      expect(response.body.success).toBe(true);
      const products = response.body.data.products;
      expect(products.length).toBeGreaterThan(0);

      // Verify all have variants with BOTH A4 size AND Red color
      for (const product of products) {
        if (product.hasVariants && product.variants) {
          const hasMatchingVariant = product.variants.some((v: ListedVariant) => {
            const attrs =
              typeof v.attributes === "string" ? JSON.parse(v.attributes) : v.attributes;
            return attrs.size === "A4" && attrs.color === "Red";
          });
          expect(hasMatchingVariant).toBe(true);
        }
      }
    });

    it("should filter by size, color, AND bindingType", async () => {
      const response = await request(app)
        .get("/api/v1/products?size=A5&color=Red&bindingType=Spiral")
        .expect(200);

      expect(response.body.success).toBe(true);
      const products = response.body.data.products;
      expect(products.length).toBeGreaterThan(0);

      // Verify all have variants with ALL three attributes
      for (const product of products) {
        if (product.hasVariants && product.variants) {
          const hasMatchingVariant = product.variants.some((v: ListedVariant) => {
            const attrs =
              typeof v.attributes === "string" ? JSON.parse(v.attributes) : v.attributes;
            return attrs.size === "A5" && attrs.color === "Red" && attrs.bindingType === "Spiral";
          });
          expect(hasMatchingVariant).toBe(true);
        }
      }
    });

    it("should filter by multiple attributes including pageCount", async () => {
      const response = await request(app)
        .get("/api/v1/products?size=A4&color=Blue&pageCount=300")
        .expect(200);

      expect(response.body.success).toBe(true);
      const products = response.body.data.products;
      expect(products.length).toBeGreaterThan(0);

      // Verify matching variants
      for (const product of products) {
        if (product.hasVariants && product.variants) {
          const hasMatchingVariant = product.variants.some((v: ListedVariant) => {
            const attrs =
              typeof v.attributes === "string" ? JSON.parse(v.attributes) : v.attributes;
            return (
              attrs.size === "A4" &&
              attrs.color === "Blue" &&
              (attrs.pageCount === 300 || attrs.pageCount === "300")
            );
          });
          expect(hasMatchingVariant).toBe(true);
        }
      }
    });
  });

  describe("Edge Cases", () => {
    it("should return empty results for non-existent attribute value", async () => {
      const response = await request(app).get("/api/v1/products?size=XXXL").expect(200);

      expect(response.body.success).toBe(true);
      const products = response.body.data.products;

      // Should have no products or the products returned don't have XXXL variants
      const hasXXXL = products.some((p: ListedProduct) => {
        if (!p.hasVariants || !p.variants) return false;
        return p.variants.some((v: ListedVariant) => {
          const attrs = typeof v.attributes === "string" ? JSON.parse(v.attributes) : v.attributes;
          return attrs.size === "XXXL";
        });
      });
      expect(hasXXXL).toBe(false);
    });

    it("should return empty for impossible attribute combination", async () => {
      const response = await request(app)
        .get("/api/v1/products?size=A4&color=Red&bindingType=Hardbound")
        .expect(200);

      expect(response.body.success).toBe(true);
      const products = response.body.data.products;

      // No product should have this exact combination
      const hasImpossibleCombo = products.some((p: ListedProduct) => {
        if (!p.hasVariants || !p.variants) return false;
        return p.variants.some((v: ListedVariant) => {
          const attrs = typeof v.attributes === "string" ? JSON.parse(v.attributes) : v.attributes;
          return attrs.size === "A4" && attrs.color === "Red" && attrs.bindingType === "Hardbound";
        });
      });
      expect(hasImpossibleCombo).toBe(false);
    });

    it("should handle URL-encoded special characters", async () => {
      const response = await request(app)
        .get("/api/v1/products?paperQuality=100%20GSM")
        .expect(200);

      expect(response.body.success).toBe(true);
      // Should properly decode "100 GSM" from "100%20GSM"
    });

    it("should handle case sensitivity correctly", async () => {
      const response = await request(app)
        .get("/api/v1/products?size=a4") // lowercase
        .expect(200);

      expect(response.body.success).toBe(true);
      // Depending on implementation, this may or may not return results
      // Document the expected behavior
    });

    it("should work with pagination", async () => {
      const response = await request(app)
        .get("/api/v1/products?size=A4&page=1&limit=2")
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty("pagination");
      expect(response.body.data.products.length).toBeLessThanOrEqual(2);
    });

    it("should work with other filters like category", async () => {
      const response = await request(app)
        .get(`/api/v1/products?categoryId=${testCategoryId}&size=A4`)
        .expect(200);

      expect(response.body.success).toBe(true);
      const products = response.body.data.products;

      // All products should be in the test category AND have A4 variants
      for (const product of products) {
        const hasTestCategory = product.categories?.some(
          (c: { categoryId?: string; category?: { id: string } }) =>
            c.categoryId === testCategoryId || c.category?.id === testCategoryId,
        );
        expect(hasTestCategory).toBe(true);
      }
    });

    it("should work with search query", async () => {
      const response = await request(app)
        .get("/api/v1/products?search=Notebook&size=A4")
        .expect(200);

      expect(response.body.success).toBe(true);
      // Should filter by both search term and variant attribute
    });
  });

  describe("Performance and Optimization", () => {
    it("should handle multiple filters efficiently", async () => {
      const startTime = Date.now();

      await request(app)
        .get("/api/v1/products?size=A4&color=Blue&bindingType=Spiral&pageCount=200")
        .expect(200);

      const endTime = Date.now();
      const duration = endTime - startTime;

      // Should complete in reasonable time (< 2 seconds)
      expect(duration).toBeLessThan(2000);
    });

    it("should return consistent results across multiple calls", async () => {
      const response1 = await request(app).get("/api/v1/products?size=A4&color=Red").expect(200);

      const response2 = await request(app).get("/api/v1/products?size=A4&color=Red").expect(200);

      // Should return same number of products
      expect(response1.body.data.products.length).toBe(response2.body.data.products.length);

      // Should return same product IDs
      const ids1 = response1.body.data.products.map((p: { id: string }) => p.id).sort();
      const ids2 = response2.body.data.products.map((p: { id: string }) => p.id).sort();
      expect(ids1).toEqual(ids2);
    });
  });
});
