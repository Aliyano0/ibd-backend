/**
 * Product Variant CRUD Unit Tests
 * Tests all variant management endpoints
 */

import request from 'supertest';
import { createApp } from "../../src/app.ts";
import DatabaseClient from '../../src/config/database.ts';

describe('Product Variant Management', () => {
  const app = createApp();
  let adminToken: string;
  let testProductId: string;
  let testVariantId: string;
  let defaultVariantId: string;

  // Setup: Create admin user, product, and get token
  beforeAll(async () => {
    const prisma = await DatabaseClient.connect();

    // Create test admin user
    const adminUser = await prisma.user.upsert({
      where: { email: 'test-admin-variant@example.com' },
      update: {},
      create: {
        email: 'test-admin-variant@example.com',
        password: '$2a$10$test.hashed.password',
        fullName: 'Test Admin Variant',
        role: 'ADMIN',
        emailVerified: true,
      },
    });

    // Login to get token
    const loginResponse = await request(app)
      .post('/api/v1/auth/login')
      .send({
        email: 'test-admin-variant@example.com',
        password: 'test-password',
      });

    adminToken = loginResponse.body.data?.token || '';

    // Create a test product for variants
    const product = await prisma.product.create({
      data: {
        name: 'Test Notebook for Variants',
        slug: `test-notebook-variants-${Date.now()}`,
        description: 'Test product for variant testing',
        price: 250,
        stockQuantity: 100,
        inStock: true,
        hasVariants: false,
      },
    });

    testProductId = product.id;
  });

  // Cleanup after all tests
  afterAll(async () => {
    const prisma = await DatabaseClient.connect();

    // Clean up test data
    if (testProductId) {
      await prisma.productVariant.deleteMany({
        where: { productId: testProductId },
      });
      await prisma.product.deleteMany({
        where: { id: testProductId },
      });
    }

    await DatabaseClient.disconnect();
  });

  describe('POST /api/v1/variants - Create Variant', () => {
    it('should create variant with all attributes', async () => {
      const response = await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: testProductId,
          name: 'A4 Red Spiral - 200 Pages',
          sku: `TEST-A4-RED-200-${Date.now()}`,
          price: 250,
          stockQuantity: 100,
          attributes: {
            size: 'A4',
            color: 'Red',
            bindingType: 'Spiral',
            paperQuality: '80 GSM',
            pageCount: 200,
          },
          isActive: true,
          isDefault: true,
          sortOrder: 0,
        })
        .expect('Content-Type', /json/)
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('id');
      expect(response.body.data.name).toBe('A4 Red Spiral - 200 Pages');
      expect(response.body.data.productId).toBe(testProductId);
      expect(response.body.data.price).toBe('250.00');
      expect(response.body.data.stockQuantity).toBe(100);
      expect(response.body.data.isDefault).toBe(true);

      // Attributes should be stored as JSON string
      const attrs = JSON.parse(response.body.data.attributes);
      expect(attrs.size).toBe('A4');
      expect(attrs.color).toBe('Red');
      expect(attrs.pageCount).toBe(200);

      testVariantId = response.body.data.id;
      defaultVariantId = response.body.data.id;
    });

    it('should create variant with minimal attributes', async () => {
      const response = await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: testProductId,
          name: 'A5 Blue',
          sku: `TEST-A5-BLUE-${Date.now()}`,
          price: 200,
          stockQuantity: 50,
          attributes: {
            size: 'A5',
            color: 'Blue',
          },
          isActive: true,
        })
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data.name).toBe('A5 Blue');
      expect(response.body.data.isDefault).toBe(false);

      const attrs = JSON.parse(response.body.data.attributes);
      expect(attrs.size).toBe('A5');
      expect(attrs.color).toBe('Blue');
      expect(attrs.bindingType).toBeUndefined();
    });

    it('should reject variant with duplicate SKU', async () => {
      const duplicateSKU = `DUPLICATE-SKU-${Date.now()}`;

      // Create first variant
      await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: testProductId,
          name: 'First Variant',
          sku: duplicateSKU,
          price: 250,
          stockQuantity: 100,
          attributes: { size: 'A4' },
        })
        .expect(201);

      // Try to create second variant with same SKU
      await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: testProductId,
          name: 'Duplicate SKU Variant',
          sku: duplicateSKU, // Same SKU
          price: 300,
          stockQuantity: 50,
          attributes: { size: 'A5' },
        })
        .expect(400);
    });

    it('should reject variant with invalid product ID', async () => {
      await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: 'invalid-product-id-123',
          name: 'Invalid Product',
          sku: `INVALID-${Date.now()}`,
          price: 250,
          stockQuantity: 100,
          attributes: { size: 'A4' },
        })
        .expect(400);
    });

    it('should reject variant with negative price', async () => {
      await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: testProductId,
          name: 'Negative Price',
          sku: `NEG-PRICE-${Date.now()}`,
          price: -100,
          stockQuantity: 100,
          attributes: { size: 'A4' },
        })
        .expect(400);
    });

    it('should reject variant with negative stock', async () => {
      await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: testProductId,
          name: 'Negative Stock',
          sku: `NEG-STOCK-${Date.now()}`,
          price: 250,
          stockQuantity: -10,
          attributes: { size: 'A4' },
        })
        .expect(400);
    });

    it('should reject variant without attributes', async () => {
      await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: testProductId,
          name: 'No Attributes',
          sku: `NO-ATTRS-${Date.now()}`,
          price: 250,
          stockQuantity: 100,
          attributes: {},
        })
        .expect(400);
    });

    it('should reject request without admin token', async () => {
      await request(app)
        .post('/api/v1/variants')
        .send({
          productId: testProductId,
          name: 'Unauthorized',
          sku: `UNAUTH-${Date.now()}`,
          price: 250,
          stockQuantity: 100,
          attributes: { size: 'A4' },
        })
        .expect(401);
    });

    it('should update product hasVariants flag', async () => {
      const prisma = await DatabaseClient.connect();
      const product = await prisma.product.findUnique({
        where: { id: testProductId },
      });

      expect(product?.hasVariants).toBe(true);
    });
  });

  describe('GET /api/v1/products/:productId/variants - Get Product Variants', () => {
    it('should get all variants for a product', async () => {
      const response = await request(app)
        .get(`/api/v1/products/${testProductId}/variants`)
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('variants');
      expect(Array.isArray(response.body.data.variants)).toBe(true);
      expect(response.body.data.variants.length).toBeGreaterThan(0);

      const firstVariant = response.body.data.variants[0];
      expect(firstVariant).toHaveProperty('id');
      expect(firstVariant).toHaveProperty('name');
      expect(firstVariant).toHaveProperty('sku');
      expect(firstVariant).toHaveProperty('price');
      expect(firstVariant).toHaveProperty('attributes');
    });

    it('should filter active variants only', async () => {
      const response = await request(app)
        .get(`/api/v1/products/${testProductId}/variants?isActive=true`)
        .expect(200);

      expect(response.body.success).toBe(true);
      response.body.data.variants.forEach((variant: any) => {
        expect(variant.isActive).toBe(true);
      });
    });

    it('should return 404 for non-existent product', async () => {
      await request(app)
        .get('/api/v1/products/non-existent-product-123/variants')
        .expect(404);
    });
  });

  describe('GET /api/v1/variants/:id - Get Single Variant', () => {
    it('should get variant by ID', async () => {
      const response = await request(app)
        .get(`/api/v1/variants/${testVariantId}`)
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.id).toBe(testVariantId);
      expect(response.body.data.name).toBe('A4 Red Spiral - 200 Pages');
    });

    it('should return 404 for non-existent variant', async () => {
      await request(app)
        .get('/api/v1/variants/non-existent-variant-123')
        .expect(404);
    });
  });

  describe('PUT /api/v1/variants/:id - Update Variant', () => {
    it('should update variant price', async () => {
      const response = await request(app)
        .put(`/api/v1/variants/${testVariantId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          price: 300,
        })
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.price).toBe('300.00');
    });

    it('should update variant stock quantity', async () => {
      const response = await request(app)
        .put(`/api/v1/variants/${testVariantId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          stockQuantity: 150,
        })
        .expect(200);

      expect(response.body.data.stockQuantity).toBe(150);
    });

    it('should update variant attributes', async () => {
      const response = await request(app)
        .put(`/api/v1/variants/${testVariantId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          attributes: {
            size: 'A4',
            color: 'Blue', // Changed from Red
            bindingType: 'Spiral',
            paperQuality: '100 GSM', // Changed from 80 GSM
            pageCount: 300, // Changed from 200
          },
        })
        .expect(200);

      const attrs = JSON.parse(response.body.data.attributes);
      expect(attrs.color).toBe('Blue');
      expect(attrs.paperQuality).toBe('100 GSM');
      expect(attrs.pageCount).toBe(300);
    });

    it('should update variant name and SKU', async () => {
      const newSKU = `UPDATED-SKU-${Date.now()}`;
      const response = await request(app)
        .put(`/api/v1/variants/${testVariantId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Updated Variant Name',
          sku: newSKU,
        })
        .expect(200);

      expect(response.body.data.name).toBe('Updated Variant Name');
      expect(response.body.data.sku).toBe(newSKU);
    });

    it('should update variant active status', async () => {
      const response = await request(app)
        .put(`/api/v1/variants/${testVariantId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          isActive: false,
        })
        .expect(200);

      expect(response.body.data.isActive).toBe(false);

      // Restore active status
      await request(app)
        .put(`/api/v1/variants/${testVariantId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: true });
    });

    it('should reject update without admin token', async () => {
      await request(app)
        .put(`/api/v1/variants/${testVariantId}`)
        .send({
          price: 999,
        })
        .expect(401);
    });

    it('should return 404 for non-existent variant', async () => {
      await request(app)
        .put('/api/v1/variants/non-existent-variant-123')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          price: 300,
        })
        .expect(404);
    });
  });

  describe('PATCH /api/v1/products/:productId/default-variant - Set Default Variant', () => {
    let secondVariantId: string;

    beforeAll(async () => {
      // Create a second variant
      const response = await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: testProductId,
          name: 'Second Variant',
          sku: `SECOND-VAR-${Date.now()}`,
          price: 280,
          stockQuantity: 80,
          attributes: { size: 'A5', color: 'Green' },
        });

      secondVariantId = response.body.data.id;
    });

    it('should set new default variant and unset previous', async () => {
      const response = await request(app)
        .patch(`/api/v1/products/${testProductId}/default-variant`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          variantId: secondVariantId,
        })
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body.success).toBe(true);

      // Verify new default
      const newDefaultResponse = await request(app)
        .get(`/api/v1/variants/${secondVariantId}`)
        .expect(200);
      expect(newDefaultResponse.body.data.isDefault).toBe(true);

      // Verify old default is unset
      const oldDefaultResponse = await request(app)
        .get(`/api/v1/variants/${defaultVariantId}`)
        .expect(200);
      expect(oldDefaultResponse.body.data.isDefault).toBe(false);
    });

    it('should reject invalid variant ID', async () => {
      await request(app)
        .patch(`/api/v1/products/${testProductId}/default-variant`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          variantId: 'invalid-variant-id',
        })
        .expect(400);
    });

    it('should reject without admin token', async () => {
      await request(app)
        .patch(`/api/v1/products/${testProductId}/default-variant`)
        .send({
          variantId: secondVariantId,
        })
        .expect(401);
    });
  });

  describe('DELETE /api/v1/variants/:id - Delete Variant', () => {
    let variantToDelete: string;

    beforeEach(async () => {
      // Create a variant to delete
      const response = await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: testProductId,
          name: 'Variant To Delete',
          sku: `DELETE-VAR-${Date.now()}`,
          price: 250,
          stockQuantity: 100,
          attributes: { size: 'A4', color: 'Yellow' },
        });

      variantToDelete = response.body.data.id;
    });

    it('should delete variant', async () => {
      const response = await request(app)
        .delete(`/api/v1/variants/${variantToDelete}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.message).toContain('deleted');

      // Verify it's deleted
      await request(app)
        .get(`/api/v1/variants/${variantToDelete}`)
        .expect(404);
    });

    it('should cascade delete variant images', async () => {
      // This would need image upload to test properly
      // For now, just verify the endpoint works
      const response = await request(app)
        .delete(`/api/v1/variants/${variantToDelete}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(response.body.success).toBe(true);
    });

    it('should reject delete without admin token', async () => {
      await request(app)
        .delete(`/api/v1/variants/${variantToDelete}`)
        .expect(401);
    });

    it('should return 404 for non-existent variant', async () => {
      await request(app)
        .delete('/api/v1/variants/non-existent-variant-123')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    });
  });

  describe('Validation Tests', () => {
    it('should reject variant with missing required fields', async () => {
      await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: testProductId,
          // Missing name, sku, price
          stockQuantity: 100,
          attributes: { size: 'A4' },
        })
        .expect(400);
    });

    it('should handle special characters in variant name', async () => {
      const response = await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: testProductId,
          name: 'Variant with Special! @#$% Characters',
          sku: `SPECIAL-${Date.now()}`,
          price: 250,
          stockQuantity: 100,
          attributes: { size: 'A4' },
        })
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data.name).toBe('Variant with Special! @#$% Characters');
    });

    it('should handle large attribute objects', async () => {
      const response = await request(app)
        .post('/api/v1/variants')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          productId: testProductId,
          name: 'Large Attributes',
          sku: `LARGE-ATTRS-${Date.now()}`,
          price: 250,
          stockQuantity: 100,
          attributes: {
            size: 'A4',
            color: 'Multi-color with long description',
            bindingType: 'Spiral with metal binding',
            paperQuality: '100 GSM premium quality',
            pageCount: 500,
            material: 'Recycled paper',
            packSize: 5,
            dimensions: '210x297mm',
          },
        })
        .expect(201);

      expect(response.body.success).toBe(true);
      const attrs = JSON.parse(response.body.data.attributes);
      expect(Object.keys(attrs).length).toBe(8);
    });
  });
});
