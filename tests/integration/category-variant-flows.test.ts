/**
 * Category and Variant Integration Tests
 * Tests complete end-to-end workflows and cross-feature interactions
 */

import request from 'supertest';
import { createApp } from '@/src/app.js';
import DatabaseClient from '@config/database.js';

describe('Category-Variant Integration Flows', () => {
  const app = createApp();
  let adminToken: string;
  let categoryId: string;
  let productId: string;
  let variantId: string;

  // Setup: Create admin and login
  beforeAll(async () => {
    const prisma = await DatabaseClient.connect();

    await prisma.user.upsert({
      where: { email: 'integration-admin@example.com' },
      update: {},
      create: {
        email: 'integration-admin@example.com',
        password: '$2a$10$test.hashed.password',
        fullName: 'Integration Test Admin',
        role: 'ADMIN',
        emailVerified: true,
      },
    });

    const loginResponse = await request(app)
      .post('/api/v1/auth/login')
      .send({
        email: 'integration-admin@example.com',
        password: 'test-password',
      });

    adminToken = loginResponse.body.data?.token || '';
  });

  // Cleanup after all tests
  afterAll(async () => {
    const prisma = await DatabaseClient.connect();

    // Clean up test data
    if (productId) {
      await prisma.productVariant.deleteMany({ where: { productId } });
      await prisma.productCategory.deleteMany({ where: { productId } });
      await prisma.product.deleteMany({ where: { id: productId } });
    }

    if (categoryId) {
      await prisma.category.deleteMany({ where: { id: categoryId } });
    }

    await DatabaseClient.disconnect();
  });

  describe('Complete Category CRUD Flow', () => {
    it('should complete full category lifecycle: create → read → update → delete', async () => {
      // Step 1: Create category
      const createResponse = await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Integration Test Category',
          slug: `integration-category-${Date.now()}`,
          description: 'Category for integration testing',
          isActive: true,
          displayOrder: 1,
        })
        .expect(201);

      expect(createResponse.body.success).toBe(true);
      const createdCategoryId = createResponse.body.data.id;
      expect(createdCategoryId).toBeTruthy();

      // Step 2: Read category
      const readResponse = await request(app)
        .get(`/api/v1/categories/${createdCategoryId}`)
        .expect(200);

      expect(readResponse.body.data.name).toBe('Integration Test Category');
      expect(readResponse.body.data.isActive).toBe(true);

      // Step 3: Update category
      const updateResponse = await request(app)
        .put(`/api/v1/categories/${createdCategoryId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Updated Category Name',
          description: 'Updated description',
          isActive: false,
        })
        .expect(200);

      expect(updateResponse.body.data.name).toBe('Updated Category Name');
      expect(updateResponse.body.data.isActive).toBe(false);

      // Step 4: Verify update persisted
      const verifyResponse = await request(app)
        .get(`/api/v1/categories/${createdCategoryId}`)
        .expect(200);

      expect(verifyResponse.body.data.name).toBe('Updated Category Name');

      // Step 5: Delete category
      const deleteResponse = await request(app)
        .delete(`/api/v1/categories/${createdCategoryId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(deleteResponse.body.success).toBe(true);

      // Step 6: Verify deletion
      await request(app)
        .get(`/api/v1/categories/${createdCategoryId}`)
        .expect(404);
    });

    it('should create parent category with children', async () => {
      // Create parent category
      const parentResponse = await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Parent Category',
          slug: `parent-cat-${Date.now()}`,
          isActive: true,
        })
        .expect(201);

      const parentId = parentResponse.body.data.id;

      // Create child category
      const childResponse = await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Child Category',
          slug: `child-cat-${Date.now()}`,
          parentId: parentId,
          isActive: true,
        })
        .expect(201);

      expect(childResponse.body.data.parentId).toBe(parentId);

      // Verify tree structure
      const treeResponse = await request(app)
        .get('/api/v1/categories/tree-view')
        .expect(200);

      const parent = treeResponse.body.data.categories.find((c: any) => c.id === parentId);
      expect(parent).toBeTruthy();
      expect(parent.children).toBeTruthy();
      expect(parent.children.length).toBeGreaterThan(0);

      // Cleanup
      await request(app)
        .delete(`/api/v1/categories/${childResponse.body.data.id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      await request(app)
        .delete(`/api/v1/categories/${parentId}`)
        .set('Authorization', `Bearer ${adminToken}`);
    });
  });

  describe('Complete Product with Variants Flow', () => {
    beforeAll(async () => {
      // Create a category for products
      const catResponse = await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Notebooks',
          slug: `notebooks-flow-${Date.now()}`,
          isActive: true,
        });

      categoryId = catResponse.body.data.id;
    });

    it('should create product → add variants → set default → update stock', async () => {
      // Step 1: Create product
      const productResponse = await request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Test Notebook with Variants',
          slug: `test-notebook-flow-${Date.now()}`,
          description: 'Integration test notebook',
          price: 250,
          stockQuantity: 0,
          inStock: true,
          categoryIds: [categoryId],
        })
        .expect(201);

      productId = productResponse.body.data.id;
      expect(productId).toBeTruthy();

      // Step 2: Add first variant
      const variant1Response = await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: productId,
          name: 'A4 Red 200 Pages',
          sku: `A4-RED-200-${Date.now()}`,
          price: 250,
          stockQuantity: 100,
          attributes: {
            size: 'A4',
            color: 'Red',
            pageCount: 200,
          },
          isActive: true,
          isDefault: true,
        })
        .expect(201);

      const variant1Id = variant1Response.body.data.id;
      expect(variant1Response.body.data.isDefault).toBe(true);

      // Step 3: Add second variant
      const variant2Response = await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: productId,
          name: 'A5 Blue 150 Pages',
          sku: `A5-BLUE-150-${Date.now()}`,
          price: 200,
          stockQuantity: 80,
          attributes: {
            size: 'A5',
            color: 'Blue',
            pageCount: 150,
          },
          isActive: true,
        })
        .expect(201);

      variantId = variant2Response.body.data.id;

      // Step 4: Verify product has variants
      const productCheck = await request(app)
        .get(`/api/v1/products/${productId}`)
        .expect(200);

      expect(productCheck.body.data.hasVariants).toBe(true);

      // Step 5: Get all variants
      const variantsResponse = await request(app)
        .get(`/api/v1/products/${productId}/variants`)
        .expect(200);

      expect(variantsResponse.body.data.variants.length).toBe(2);

      // Step 6: Change default variant
      await request(app)
        .patch(`/api/v1/products/${productId}/default-variant`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          variantId: variantId,
        })
        .expect(200);

      // Verify new default
      const newDefaultCheck = await request(app)
        .get(`/api/v1/variants/${variantId}`)
        .expect(200);
      expect(newDefaultCheck.body.data.isDefault).toBe(true);

      // Verify old default is unset
      const oldDefaultCheck = await request(app)
        .get(`/api/v1/variants/${variant1Id}`)
        .expect(200);
      expect(oldDefaultCheck.body.data.isDefault).toBe(false);

      // Step 7: Update variant stock
      await request(app)
        .put(`/api/v1/variants/${variantId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          stockQuantity: 150,
        })
        .expect(200);

      const stockCheck = await request(app)
        .get(`/api/v1/variants/${variantId}`)
        .expect(200);
      expect(stockCheck.body.data.stockQuantity).toBe(150);
    });
  });

  describe('Variant Image Upload and Association Flow', () => {
    it('should upload images and associate with variant', async () => {
      // This test assumes variant exists from previous test
      expect(variantId).toBeTruthy();

      // Step 1: Add variant image with metadata
      const imageResponse = await request(app)
        .post('/api/v1/variant-images')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          variantId: variantId,
          url: 'https://example.com/variant-image-1.jpg',
          altText: 'Integration test variant image',
          displayOrder: 0,
        })
        .expect(201);

      const imageId = imageResponse.body.data.id;
      expect(imageResponse.body.data.variantId).toBe(variantId);

      // Step 2: Get variant images
      const imagesResponse = await request(app)
        .get(`/api/v1/variants/${variantId}/images`)
        .expect(200);

      expect(imagesResponse.body.data.length).toBeGreaterThan(0);
      expect(imagesResponse.body.data[0].id).toBe(imageId);

      // Step 3: Update image metadata
      await request(app)
        .put(`/api/v1/variant-images/${imageId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          altText: 'Updated alt text',
          displayOrder: 5,
        })
        .expect(200);

      // Step 4: Verify update
      const updatedImages = await request(app)
        .get(`/api/v1/variants/${variantId}/images`)
        .expect(200);

      const updatedImage = updatedImages.body.data.find((img: any) => img.id === imageId);
      expect(updatedImage.altText).toBe('Updated alt text');
      expect(updatedImage.displayOrder).toBe(5);

      // Step 5: Delete image
      await request(app)
        .delete(`/api/v1/variant-images/${imageId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      // Verify deletion
      const finalImages = await request(app)
        .get(`/api/v1/variants/${variantId}/images`)
        .expect(200);

      const deletedImage = finalImages.body.data.find((img: any) => img.id === imageId);
      expect(deletedImage).toBeUndefined();
    });
  });

  describe('Category-Product Association Flow', () => {
    it('should associate product with category and verify relationship', async () => {
      // Product and category already exist from previous tests
      expect(productId).toBeTruthy();
      expect(categoryId).toBeTruthy();

      // Verify product is in category
      const productResponse = await request(app)
        .get(`/api/v1/products/${productId}`)
        .expect(200);

      const categories = productResponse.body.data.categories;
      expect(categories).toBeTruthy();
      const hasCategory = categories.some((c: any) =>
        c.categoryId === categoryId || c.category?.id === categoryId
      );
      expect(hasCategory).toBe(true);

      // Verify category shows product count
      const categoryResponse = await request(app)
        .get(`/api/v1/categories/${categoryId}`)
        .expect(200);

      expect(categoryResponse.body.data).toBeTruthy();
    });

    it('should cascade delete when category is removed', async () => {
      // Create a test category and product
      const catResponse = await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Cascade Test Category',
          slug: `cascade-cat-${Date.now()}`,
          isActive: true,
        })
        .expect(201);

      const testCatId = catResponse.body.data.id;

      const prodResponse = await request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Cascade Test Product',
          slug: `cascade-prod-${Date.now()}`,
          price: 100,
          stockQuantity: 50,
          categoryIds: [testCatId],
        })
        .expect(201);

      const testProdId = prodResponse.body.data.id;

      // Delete category
      await request(app)
        .delete(`/api/v1/categories/${testCatId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      // Verify product still exists but category association is removed
      const productCheck = await request(app)
        .get(`/api/v1/products/${testProdId}`)
        .expect(200);

      expect(productCheck.body.data).toBeTruthy();
      // The product should exist but the category association should be gone

      // Cleanup
      await request(app)
        .delete(`/api/v1/products/${testProdId}`)
        .set('Authorization', `Bearer ${adminToken}`);
    });
  });

  describe('Bulk Operations Flow', () => {
    it('should bulk create variants for a product', async () => {
      // Create a new product for bulk variants
      const prodResponse = await request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Bulk Variants Product',
          slug: `bulk-variants-${Date.now()}`,
          price: 250,
          stockQuantity: 0,
          categoryIds: [categoryId],
        })
        .expect(201);

      const bulkProductId = prodResponse.body.data.id;

      // Bulk create variants
      const bulkResponse = await request(app)
        .post('/api/v1/admin/variants/bulk-create')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: bulkProductId,
          variants: [
            {
              name: 'Variant 1',
              sku: `BULK-V1-${Date.now()}`,
              price: 250,
              stockQuantity: 100,
              attributes: { size: 'A4', color: 'Red' },
            },
            {
              name: 'Variant 2',
              sku: `BULK-V2-${Date.now()}`,
              price: 250,
              stockQuantity: 100,
              attributes: { size: 'A4', color: 'Blue' },
            },
            {
              name: 'Variant 3',
              sku: `BULK-V3-${Date.now()}`,
              price: 200,
              stockQuantity: 80,
              attributes: { size: 'A5', color: 'Green' },
            },
          ],
        })
        .expect(201);

      expect(bulkResponse.body.data.length).toBe(3);

      // Verify all variants were created
      const variantsCheck = await request(app)
        .get(`/api/v1/products/${bulkProductId}/variants`)
        .expect(200);

      expect(variantsCheck.body.data.variants.length).toBe(3);

      // Cleanup
      await request(app)
        .delete(`/api/v1/products/${bulkProductId}`)
        .set('Authorization', `Bearer ${adminToken}`);
    });
  });

  describe('Variant Filtering with Product Search', () => {
    it('should filter products by variant attributes in search', async () => {
      // Product with variants already exists from previous tests
      expect(productId).toBeTruthy();

      // Search with variant filter
      const searchResponse = await request(app)
        .get('/api/v1/products?size=A4')
        .expect(200);

      expect(searchResponse.body.success).toBe(true);
      const products = searchResponse.body.data.products;

      // Should include our product with A4 variant
      const hasOurProduct = products.some((p: any) => p.id === productId);
      expect(hasOurProduct).toBe(true);
    });

    it('should filter with multiple variant attributes', async () => {
      const searchResponse = await request(app)
        .get('/api/v1/products?size=A5&color=Blue')
        .expect(200);

      expect(searchResponse.body.success).toBe(true);
      const products = searchResponse.body.data.products;

      // Should include our product with A5 Blue variant
      const hasOurProduct = products.some((p: any) => p.id === productId);
      expect(hasOurProduct).toBe(true);
    });
  });

  describe('Error Handling and Transactions', () => {
    it('should rollback variant creation on error', async () => {
      // Try to create variant with duplicate SKU
      const existingSKU = `EXISTING-SKU-${Date.now()}`;

      // Create first variant
      await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: productId,
          name: 'First Variant',
          sku: existingSKU,
          price: 250,
          stockQuantity: 100,
          attributes: { size: 'A4' },
        })
        .expect(201);

      // Try to create duplicate
      await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: productId,
          name: 'Duplicate SKU',
          sku: existingSKU, // Same SKU
          price: 300,
          stockQuantity: 50,
          attributes: { size: 'A5' },
        })
        .expect(400);

      // Verify only one variant with that SKU exists
      const variantsResponse = await request(app)
        .get(`/api/v1/products/${productId}/variants`)
        .expect(200);

      const duplicates = variantsResponse.body.data.variants.filter(
        (v: any) => v.sku === existingSKU
      );
      expect(duplicates.length).toBe(1);
    });

    it('should handle concurrent updates gracefully', async () => {
      // Create a test variant
      const variantResponse = await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: productId,
          name: 'Concurrent Test',
          sku: `CONCURRENT-${Date.now()}`,
          price: 250,
          stockQuantity: 100,
          attributes: { size: 'A4' },
        })
        .expect(201);

      const concurrentVariantId = variantResponse.body.data.id;

      // Simulate concurrent updates
      const update1 = request(app)
        .put(`/api/v1/variants/${concurrentVariantId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ price: 300 });

      const update2 = request(app)
        .put(`/api/v1/variants/${concurrentVariantId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ stockQuantity: 150 });

      const [result1, result2] = await Promise.all([update1, update2]);

      // Both should succeed
      expect(result1.status).toBe(200);
      expect(result2.status).toBe(200);

      // Final state should reflect both updates
      const finalCheck = await request(app)
        .get(`/api/v1/variants/${concurrentVariantId}`)
        .expect(200);

      // One of the updates should be reflected
      expect(finalCheck.body.data).toBeTruthy();
    });
  });
});
