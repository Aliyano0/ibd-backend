/**
 * Bulk Operations Integration Tests
 * Tests category and variant bulk operations
 */

import { describeDb } from "../helpers/db-availability.js";
import { createTestUser } from "../helpers/auth.js";
import request from "supertest";
import { createApp } from "@/src/app.js";
import DatabaseClient, { prisma } from "@config/database.js";

describeDb("Bulk Operations", () => {
  // Delete only hides a category, so names from an earlier run on the same database stay taken.
  const runId = Date.now();
  const app = createApp();
  let authToken: string;
  let _adminUserId: string;
  let testProductId: string;
  let _testCategoryId: string;

  beforeAll(async () => {
    const admin = await createTestUser("ADMIN", "bulkops.admin@test.com");
    _adminUserId = admin.id;
    authToken = admin.bearer;

    // Create test product
    const product = await prisma.product.create({
      data: {
        name: "Test Whiteboard",
        slug: "test-whiteboard-bulk",
        sku: "TWB-BULK-001",
        price: 5000,
        stockQuantity: 100,
        description: "Test product for bulk operations",
      },
    });
    testProductId = product.id;

    // Create test category
    const category = await prisma.category.create({
      data: {
        name: "Test Category Bulk",
        slug: "test-category-bulk",
        isActive: true,
      },
    });
    _testCategoryId = category.id;
  });

  afterAll(async () => {
    // Cleanup
    await prisma.productVariant.deleteMany({
      where: { productId: testProductId },
    });
    // Only what this file made: other files run at the same time, and some of their slugs contain "bulk" too.
    await prisma.product.deleteMany({
      where: {
        OR: [{ id: testProductId }, { slug: { startsWith: "test-product-delete-all-" } }],
      },
    });
    await prisma.category.deleteMany({
      where: {
        OR: [{ slug: "test-category-bulk" }, { slug: { startsWith: "bulk-category-" } }],
      },
    });
    await prisma.user.deleteMany({
      where: { email: { contains: "bulkops" } },
    });
    // Not prisma.$disconnect(): that leaves our connection pool open and Jest never exits.
    await DatabaseClient.disconnect();
  });

  describe("POST /api/v1/variants/bulk-create", () => {
    it("should create multiple variants successfully", async () => {
      const response = await request(app)
        .post("/api/v1/variants/bulk-create")
        .set("Authorization", authToken)
        .send({
          productId: testProductId,
          variants: [
            {
              name: "2x3 ft",
              sku: "TWB-BULK-2X3",
              price: 3000,
              stockQuantity: 50,
              attributes: { size: "2x3 ft" },
              isActive: true,
              isDefault: true,
            },
            {
              name: "3x4 ft",
              sku: "TWB-BULK-3X4",
              price: 5000,
              stockQuantity: 30,
              attributes: { size: "3x4 ft" },
              isActive: true,
            },
            {
              name: "4x6 ft",
              sku: "TWB-BULK-4X6",
              price: 7500,
              stockQuantity: 20,
              attributes: { size: "4x6 ft" },
              isActive: true,
            },
          ],
        })
        .expect("Content-Type", /json/)
        .expect(201);

      expect(response.body).toHaveProperty("success", true);
      expect(response.body.data.variants).toHaveLength(3);
      expect(response.body.data.variants[0]).toHaveProperty("name", "2x3 ft");
      expect(response.body.data.variants[0].attributes).toHaveProperty("size", "2x3 ft");
    });

    it("should reject duplicate SKUs in batch", async () => {
      const response = await request(app)
        .post("/api/v1/variants/bulk-create")
        .set("Authorization", authToken)
        .send({
          productId: testProductId,
          variants: [
            {
              name: "Variant 1",
              sku: "DUPLICATE-SKU",
              price: 1000,
              attributes: { size: "small" },
            },
            {
              name: "Variant 2",
              sku: "DUPLICATE-SKU",
              price: 2000,
              attributes: { size: "large" },
            },
          ],
        })
        .expect("Content-Type", /json/)
        .expect(400);

      expect(response.body).toHaveProperty("success", false);
      expect(response.body.message).toMatch(/Duplicate SKUs/i);
    });

    it("should reject if product does not exist", async () => {
      const response = await request(app)
        .post("/api/v1/variants/bulk-create")
        .set("Authorization", authToken)
        .send({
          productId: "non-existent-id",
          variants: [
            {
              name: "Test Variant",
              sku: "TEST-SKU",
              price: 1000,
              attributes: { size: "medium" },
            },
          ],
        })
        .expect("Content-Type", /json/)
        .expect(404);

      expect(response.body).toHaveProperty("success", false);
    });

    it("should enforce maximum 50 variants per batch", async () => {
      const variants = Array.from({ length: 51 }, (_, i) => ({
        name: `Variant ${i + 1}`,
        sku: `BULK-TEST-${i + 1}`,
        price: 1000 + i * 100,
        attributes: { size: `size-${i + 1}` },
      }));

      const response = await request(app)
        .post("/api/v1/variants/bulk-create")
        .set("Authorization", authToken)
        .send({
          productId: testProductId,
          variants,
        })
        .expect("Content-Type", /json/)
        .expect(422);

      expect(response.body).toHaveProperty("success", false);
    });

    it("should require authentication", async () => {
      await request(app)
        .post("/api/v1/variants/bulk-create")
        .send({
          productId: testProductId,
          variants: [],
        })
        .expect(401);
    });
  });

  describe("PUT /api/v1/variants/bulk-update", () => {
    let variantIds: string[] = [];

    beforeAll(async () => {
      // Create test variants
      const variant1 = await prisma.productVariant.create({
        data: {
          productId: testProductId,
          name: "Update Test 1",
          sku: "UPDATE-TEST-1",
          price: 1000,
          stockQuantity: 10,
          attributes: JSON.stringify({ color: "red" }),
        },
      });

      const variant2 = await prisma.productVariant.create({
        data: {
          productId: testProductId,
          name: "Update Test 2",
          sku: "UPDATE-TEST-2",
          price: 2000,
          stockQuantity: 20,
          attributes: JSON.stringify({ color: "blue" }),
        },
      });

      variantIds = [variant1.id, variant2.id];
    });

    it("should update multiple variants successfully", async () => {
      const response = await request(app)
        .put("/api/v1/variants/bulk-update")
        .set("Authorization", authToken)
        .send({
          updates: [
            {
              variantId: variantIds[0],
              data: {
                price: 1500,
                stockQuantity: 15,
              },
            },
            {
              variantId: variantIds[1],
              data: {
                name: "Updated Name",
                isActive: false,
              },
            },
          ],
        })
        .expect("Content-Type", /json/)
        .expect(200);

      expect(response.body).toHaveProperty("success", true);
      expect(response.body.data.variants).toHaveLength(2);
      expect(Number(response.body.data.variants[0].price)).toBe(1500);
      expect(response.body.data.variants[1]).toHaveProperty("name", "Updated Name");
    });

    it("should reject if variant does not exist", async () => {
      const response = await request(app)
        .put("/api/v1/variants/bulk-update")
        .set("Authorization", authToken)
        .send({
          updates: [
            {
              variantId: "non-existent-id",
              data: { price: 1000 },
            },
          ],
        })
        .expect("Content-Type", /json/)
        .expect(404);

      expect(response.body).toHaveProperty("success", false);
    });
  });

  describe("DELETE /api/v1/variants/bulk-delete", () => {
    let deleteVariantIds: string[] = [];

    beforeEach(async () => {
      // Create test variants for deletion
      const variant1 = await prisma.productVariant.create({
        data: {
          productId: testProductId,
          name: "Delete Test 1",
          sku: `DELETE-TEST-1-${Date.now()}`,
          price: 1000,
          attributes: JSON.stringify({ size: "small" }),
        },
      });

      const variant2 = await prisma.productVariant.create({
        data: {
          productId: testProductId,
          name: "Delete Test 2",
          sku: `DELETE-TEST-2-${Date.now()}`,
          price: 2000,
          attributes: JSON.stringify({ size: "large" }),
        },
      });

      deleteVariantIds = [variant1.id, variant2.id];
    });

    it("should delete multiple variants successfully", async () => {
      const response = await request(app)
        .delete("/api/v1/variants/bulk-delete")
        .set("Authorization", authToken)
        .send({
          variantIds: deleteVariantIds,
        })
        .expect("Content-Type", /json/)
        .expect(200);

      expect(response.body).toHaveProperty("success", true);
      expect(response.body.data.deletedCount).toBe(2);

      // Verify deletion
      const remainingVariants = await prisma.productVariant.findMany({
        where: { id: { in: deleteVariantIds } },
      });
      expect(remainingVariants).toHaveLength(0);
    });

    it("should update product hasVariants flag when all variants deleted", async () => {
      // Create product with only test variants
      const product = await prisma.product.create({
        data: {
          name: "Test Product Delete All",
          slug: `test-product-delete-all-${Date.now()}`,
          sku: `TPD-ALL-${Date.now()}`,
          price: 5000,
          hasVariants: true,
        },
      });

      const variant = await prisma.productVariant.create({
        data: {
          productId: product.id,
          name: "Only Variant",
          sku: `ONLY-VARIANT-${Date.now()}`,
          price: 1000,
          attributes: JSON.stringify({ size: "medium" }),
        },
      });

      await request(app)
        .delete("/api/v1/variants/bulk-delete")
        .set("Authorization", authToken)
        .send({
          variantIds: [variant.id],
        })
        .expect(200);

      const updatedProduct = await prisma.product.findUnique({
        where: { id: product.id },
      });
      expect(updatedProduct?.hasVariants).toBe(false);
    });
  });

  describe("Bulk operations keep the default variant consistent", () => {
    const makeProductWithVariants = async () => {
      const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const product = await prisma.product.create({
        data: {
          name: "Default Rules",
          slug: `default-rules-${stamp}`,
          sku: `DR-${stamp}`,
          price: 100,
        },
      });
      const [first, second] = await Promise.all(
        [1, 2].map((n) =>
          prisma.productVariant.create({
            data: {
              productId: product.id,
              name: `Variant ${n}`,
              sku: `DR-${n}-${stamp}`,
              price: 100,
              isDefault: n === 1,
              attributes: JSON.stringify({ size: String(n) }),
            },
          }),
        ),
      );
      await prisma.product.update({
        where: { id: product.id },
        data: { hasVariants: true, defaultVariantId: first.id },
      });
      return { productId: product.id, defaultId: first.id, otherId: second.id };
    };

    afterAll(async () => {
      await prisma.product.deleteMany({ where: { slug: { startsWith: "default-rules-" } } });
    });

    it("bulk delete clears the product's default even when other variants remain", async () => {
      const { productId, defaultId } = await makeProductWithVariants();

      await request(app)
        .delete("/api/v1/variants/bulk-delete")
        .set("Authorization", authToken)
        .send({ variantIds: [defaultId] })
        .expect(200);

      const product = await prisma.product.findUnique({ where: { id: productId } });
      expect(product).toMatchObject({ defaultVariantId: null, hasVariants: true });
    });

    it("bulk delete of another variant leaves the default alone", async () => {
      const { productId, defaultId, otherId } = await makeProductWithVariants();

      await request(app)
        .delete("/api/v1/variants/bulk-delete")
        .set("Authorization", authToken)
        .send({ variantIds: [otherId] })
        .expect(200);

      const product = await prisma.product.findUnique({ where: { id: productId } });
      expect(product).toMatchObject({ defaultVariantId: defaultId, hasVariants: true });
    });

    it("bulk update refuses to change which variant is the default", async () => {
      const { otherId } = await makeProductWithVariants();

      await request(app)
        .put("/api/v1/variants/bulk-update")
        .set("Authorization", authToken)
        .send({ updates: [{ variantId: otherId, data: { isDefault: true } }] })
        .expect(422);

      const variant = await prisma.productVariant.findUnique({ where: { id: otherId } });
      expect(variant?.isDefault).toBe(false);
    });
  });

  describe("GET /api/v1/categories/tree-view", () => {
    beforeAll(async () => {
      // Create category hierarchy
      const parent = await prisma.category.create({
        data: {
          name: `Parent Category Tree ${runId}`,
          slug: `parent-category-tree-${runId}`,
          displayOrder: 1,
        },
      });

      await prisma.category.createMany({
        data: [
          {
            name: `Child 1 Tree ${runId}`,
            slug: `child-1-tree-${runId}`,
            parentId: parent.id,
            displayOrder: 1,
          },
          {
            name: `Child 2 Tree ${runId}`,
            slug: `child-2-tree-${runId}`,
            parentId: parent.id,
            displayOrder: 2,
          },
        ],
      });
    });

    it("should return category tree with product counts", async () => {
      const response = await request(app)
        .get("/api/v1/categories/tree-view")
        .set("Authorization", authToken)
        .expect("Content-Type", /json/)
        .expect(200);

      expect(response.body).toHaveProperty("success", true);
      expect(Array.isArray(response.body.data.categories)).toBe(true);
      expect(response.body.data.categories[0]).toHaveProperty("children");
      expect(response.body.data.categories[0]).toHaveProperty("_count");
    });
  });

  describe("PUT /api/v1/categories/reorder", () => {
    let reorderCategoryIds: string[] = [];

    beforeAll(async () => {
      const cat1 = await prisma.category.create({
        data: {
          name: `Reorder Test 1 ${runId}`,
          slug: `reorder-test-1-${runId}`,
          displayOrder: 1,
        },
      });

      const cat2 = await prisma.category.create({
        data: {
          name: `Reorder Test 2 ${runId}`,
          slug: `reorder-test-2-${runId}`,
          displayOrder: 2,
        },
      });

      reorderCategoryIds = [cat1.id, cat2.id];
    });

    it("should reorder categories successfully", async () => {
      const response = await request(app)
        .put("/api/v1/categories/reorder")
        .set("Authorization", authToken)
        .send({
          order: [
            { id: reorderCategoryIds[0], displayOrder: 10 },
            { id: reorderCategoryIds[1], displayOrder: 5 },
          ],
        })
        .expect("Content-Type", /json/)
        .expect(200);

      expect(response.body).toHaveProperty("success", true);

      // Verify order changed
      const cat1 = await prisma.category.findUnique({
        where: { id: reorderCategoryIds[0] },
      });
      expect(cat1?.displayOrder).toBe(10);
    });

    it("should reject empty order array", async () => {
      const response = await request(app)
        .put("/api/v1/categories/reorder")
        .set("Authorization", authToken)
        .send({
          order: [],
        })
        .expect("Content-Type", /json/)
        .expect(400);

      expect(response.body).toHaveProperty("success", false);
    });
  });

  describe("POST /api/v1/categories/bulk-create", () => {
    it("should create multiple categories successfully", async () => {
      const timestamp = Date.now();
      const response = await request(app)
        .post("/api/v1/categories/bulk-create")
        .set("Authorization", authToken)
        .send({
          categories: [
            {
              name: `Bulk Category 1-${timestamp}`,
              slug: `bulk-category-1-${timestamp}`,
              description: "Test category 1",
              displayOrder: 1,
            },
            {
              name: `Bulk Category 2-${timestamp}`,
              slug: `bulk-category-2-${timestamp}`,
              description: "Test category 2",
              displayOrder: 2,
            },
          ],
        })
        .expect("Content-Type", /json/)
        .expect(201);

      expect(response.body).toHaveProperty("success", true);
      expect(response.body.data.categories).toHaveLength(2);
    });

    it("should reject duplicate slugs in batch", async () => {
      const response = await request(app)
        .post("/api/v1/categories/bulk-create")
        .set("Authorization", authToken)
        .send({
          categories: [
            {
              name: "Cat 1",
              slug: "duplicate-slug-test",
            },
            {
              name: "Cat 2",
              slug: "duplicate-slug-test",
            },
          ],
        })
        .expect("Content-Type", /json/)
        .expect(400);

      expect(response.body).toHaveProperty("success", false);
      expect(response.body.message).toMatch(/Duplicate slugs/i);
    });
  });

  describe("DELETE /api/v1/categories/bulk-delete", () => {
    let deleteCategoryIds: string[] = [];

    beforeEach(async () => {
      const cat1 = await prisma.category.create({
        data: {
          name: `Delete Cat 1-${Date.now()}`,
          slug: `delete-cat-1-${Date.now()}`,
        },
      });

      const cat2 = await prisma.category.create({
        data: {
          name: `Delete Cat 2-${Date.now()}`,
          slug: `delete-cat-2-${Date.now()}`,
        },
      });

      deleteCategoryIds = [cat1.id, cat2.id];
    });

    it("should delete multiple categories successfully", async () => {
      const response = await request(app)
        .delete("/api/v1/categories/bulk-delete")
        .set("Authorization", authToken)
        .send({
          categoryIds: deleteCategoryIds,
        })
        .expect("Content-Type", /json/)
        .expect(200);

      expect(response.body).toHaveProperty("success", true);
      expect(response.body.data.deletedCount).toBe(2);
    });

    it("should prevent deletion of categories with children", async () => {
      const parent = await prisma.category.create({
        data: {
          name: `Parent With Children-${Date.now()}`,
          slug: `parent-with-children-${Date.now()}`,
        },
      });

      await prisma.category.create({
        data: {
          name: `Child Category-${Date.now()}`,
          slug: `child-category-${Date.now()}`,
          parentId: parent.id,
        },
      });

      const response = await request(app)
        .delete("/api/v1/categories/bulk-delete")
        .set("Authorization", authToken)
        .send({
          categoryIds: [parent.id],
        })
        .expect("Content-Type", /json/)
        .expect(400);

      expect(response.body).toHaveProperty("success", false);
      expect(response.body.message).toMatch(/subcategories/i);
    });
  });
});
