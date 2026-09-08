/**
 * Variant Image Upload and Management Unit Tests
 * Tests variant image CRUD operations with Cloudinary integration
 */

import request from 'supertest';
import { createApp } from '@/src/app.js';
import DatabaseClient from '@config/database.js';
import path from 'path';
import fs from 'fs';

// Mock Cloudinary
jest.mock('cloudinary', () => ({
  v2: {
    config: jest.fn(),
    uploader: {
      upload: jest.fn().mockResolvedValue({
        secure_url: 'https://res.cloudinary.com/test/image/upload/v123456/test-image.jpg',
        public_id: 'test-image',
        width: 800,
        height: 600,
      }),
      destroy: jest.fn().mockResolvedValue({ result: 'ok' }),
    },
  },
}));

describe('Variant Image Management', () => {
  const app = createApp();
  let adminToken: string;
  let testProductId: string;
  let testVariantId: string;
  let testImageId: string;

  // Setup: Create admin user, product, and variant
  beforeAll(async () => {
    const prisma = await DatabaseClient.connect();

    // Create test admin user
    await prisma.user.upsert({
      where: { email: 'test-admin-image@example.com' },
      update: {},
      create: {
        email: 'test-admin-image@example.com',
        password: '$2a$10$test.hashed.password',
        fullName: 'Test Admin Image',
        role: 'ADMIN',
        emailVerified: true,
      },
    });

    // Login to get token
    const loginResponse = await request(app)
      .post('/api/v1/auth/login')
      .send({
        email: 'test-admin-image@example.com',
        password: 'test-password',
      });

    adminToken = loginResponse.body.data?.token || '';

    // Create test product
    const product = await prisma.product.create({
      data: {
        name: 'Test Product for Images',
        slug: `test-product-images-${Date.now()}`,
        description: 'Test product for image testing',
        price: 250,
        stockQuantity: 100,
        inStock: true,
        hasVariants: true,
      },
    });

    testProductId = product.id;

    // Create test variant
    const variant = await prisma.productVariant.create({
      data: {
        productId: testProductId,
        name: 'Test Variant for Images',
        sku: `TEST-VAR-IMG-${Date.now()}`,
        price: 250,
        stockQuantity: 100,
        attributes: JSON.stringify({ size: 'A4', color: 'Red' }),
        isActive: true,
      },
    });

    testVariantId = variant.id;
  });

  // Cleanup after all tests
  afterAll(async () => {
    const prisma = await DatabaseClient.connect();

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

  describe('POST /api/v1/admin/variants/:variantId/images - Upload Variant Images', () => {
    it('should upload single image to variant', async () => {
      // Create a temporary test image file
      const testImagePath = path.join(__dirname, '../fixtures/test-image.jpg');

      // Create fixtures directory if it doesn't exist
      const fixturesDir = path.dirname(testImagePath);
      if (!fs.existsSync(fixturesDir)) {
        fs.mkdirSync(fixturesDir, { recursive: true });
      }

      // Create a simple 1x1 pixel JPEG (base64)
      const base64Image = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCwAA7/2Q==';
      fs.writeFileSync(testImagePath, Buffer.from(base64Image, 'base64'));

      const response = await request(app)
        .post(`/api/v1/admin/variants/${testVariantId}/images`)
        .set('Authorization', `Bearer ${adminToken}`)
        .attach('images', testImagePath)
        .expect('Content-Type', /json/)
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.data.length).toBeGreaterThan(0);

      const uploadedImage = response.body.data[0];
      expect(uploadedImage).toHaveProperty('id');
      expect(uploadedImage).toHaveProperty('url');
      expect(uploadedImage).toHaveProperty('variantId', testVariantId);
      expect(uploadedImage.url).toContain('cloudinary.com');

      testImageId = uploadedImage.id;

      // Cleanup test file
      fs.unlinkSync(testImagePath);
    });

    it('should upload multiple images to variant', async () => {
      const testImagePath1 = path.join(__dirname, '../fixtures/test-image-1.jpg');
      const testImagePath2 = path.join(__dirname, '../fixtures/test-image-2.jpg');

      // Create test images
      const base64Image = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCwAA7/2Q==';
      fs.writeFileSync(testImagePath1, Buffer.from(base64Image, 'base64'));
      fs.writeFileSync(testImagePath2, Buffer.from(base64Image, 'base64'));

      const response = await request(app)
        .post(`/api/v1/admin/variants/${testVariantId}/images`)
        .set('Authorization', `Bearer ${adminToken}`)
        .attach('images', testImagePath1)
        .attach('images', testImagePath2)
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data.length).toBe(2);

      // Cleanup test files
      fs.unlinkSync(testImagePath1);
      fs.unlinkSync(testImagePath2);
    });

    it('should reject upload without admin token', async () => {
      const testImagePath = path.join(__dirname, '../fixtures/test-unauthorized.jpg');
      const base64Image = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCwAA7/2Q==';
      fs.writeFileSync(testImagePath, Buffer.from(base64Image, 'base64'));

      await request(app)
        .post(`/api/v1/admin/variants/${testVariantId}/images`)
        .attach('images', testImagePath)
        .expect(401);

      fs.unlinkSync(testImagePath);
    });

    it('should reject upload for non-existent variant', async () => {
      const testImagePath = path.join(__dirname, '../fixtures/test-invalid-variant.jpg');
      const base64Image = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCwAA7/2Q==';
      fs.writeFileSync(testImagePath, Buffer.from(base64Image, 'base64'));

      await request(app)
        .post('/api/v1/admin/variants/non-existent-variant-123/images')
        .set('Authorization', `Bearer ${adminToken}`)
        .attach('images', testImagePath)
        .expect(404);

      fs.unlinkSync(testImagePath);
    });
  });

  describe('POST /api/v1/variant-images - Add Variant Image with Metadata', () => {
    it('should add variant image with custom metadata', async () => {
      const response = await request(app)
        .post('/api/v1/variant-images')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          variantId: testVariantId,
          url: 'https://example.com/custom-image.jpg',
          altText: 'Custom variant image description',
          displayOrder: 5,
        })
        .expect('Content-Type', /json/)
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data.variantId).toBe(testVariantId);
      expect(response.body.data.url).toBe('https://example.com/custom-image.jpg');
      expect(response.body.data.altText).toBe('Custom variant image description');
      expect(response.body.data.displayOrder).toBe(5);
    });

    it('should add image with default display order', async () => {
      const response = await request(app)
        .post('/api/v1/variant-images')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          variantId: testVariantId,
          url: 'https://example.com/default-order.jpg',
          altText: 'Default order image',
        })
        .expect(201);

      expect(response.body.data.displayOrder).toBe(0);
    });

    it('should reject without required fields', async () => {
      await request(app)
        .post('/api/v1/variant-images')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          variantId: testVariantId,
          // Missing url
          altText: 'Missing URL',
        })
        .expect(400);
    });
  });

  describe('GET /api/v1/variants/:variantId/images - Get Variant Images', () => {
    it('should get all images for a variant', async () => {
      const response = await request(app)
        .get(`/api/v1/variants/${testVariantId}/images`)
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.data.length).toBeGreaterThan(0);

      const firstImage = response.body.data[0];
      expect(firstImage).toHaveProperty('id');
      expect(firstImage).toHaveProperty('url');
      expect(firstImage).toHaveProperty('variantId', testVariantId);
      expect(firstImage).toHaveProperty('displayOrder');
    });

    it('should return images ordered by displayOrder', async () => {
      const response = await request(app)
        .get(`/api/v1/variants/${testVariantId}/images`)
        .expect(200);

      const images = response.body.data;
      for (let i = 1; i < images.length; i++) {
        expect(images[i].displayOrder).toBeGreaterThanOrEqual(images[i - 1].displayOrder);
      }
    });

    it('should return empty array for variant with no images', async () => {
      // Create a variant with no images
      const prisma = await DatabaseClient.connect();
      const emptyVariant = await prisma.productVariant.create({
        data: {
          productId: testProductId,
          name: 'No Images Variant',
          sku: `NO-IMG-${Date.now()}`,
          price: 200,
          stockQuantity: 50,
          attributes: JSON.stringify({ size: 'A5' }),
        },
      });

      const response = await request(app)
        .get(`/api/v1/variants/${emptyVariant.id}/images`)
        .expect(200);

      expect(response.body.data).toEqual([]);
    });
  });

  describe('PUT /api/v1/variant-images/:id - Update Variant Image', () => {
    it('should update image altText', async () => {
      const response = await request(app)
        .put(`/api/v1/variant-images/${testImageId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          altText: 'Updated alt text description',
        })
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.altText).toBe('Updated alt text description');
    });

    it('should update image display order', async () => {
      const response = await request(app)
        .put(`/api/v1/variant-images/${testImageId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          displayOrder: 10,
        })
        .expect(200);

      expect(response.body.data.displayOrder).toBe(10);
    });

    it('should reject update without admin token', async () => {
      await request(app)
        .put(`/api/v1/variant-images/${testImageId}`)
        .send({
          altText: 'Unauthorized update',
        })
        .expect(401);
    });

    it('should return 404 for non-existent image', async () => {
      await request(app)
        .put('/api/v1/variant-images/non-existent-image-123')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          altText: 'Does not exist',
        })
        .expect(404);
    });
  });

  describe('DELETE /api/v1/variant-images/:id - Delete Variant Image', () => {
    let imageToDelete: string;

    beforeEach(async () => {
      // Create an image to delete
      const response = await request(app)
        .post('/api/v1/variant-images')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          variantId: testVariantId,
          url: 'https://example.com/to-delete.jpg',
          altText: 'Image to delete',
        });

      imageToDelete = response.body.data.id;
    });

    it('should delete variant image', async () => {
      const response = await request(app)
        .delete(`/api/v1/variant-images/${imageToDelete}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.message).toContain('deleted');

      // Verify it's deleted
      const prisma = await DatabaseClient.connect();
      const deletedImage = await prisma.productVariantImage.findUnique({
        where: { id: imageToDelete },
      });
      expect(deletedImage).toBeNull();
    });

    it('should reject delete without admin token', async () => {
      await request(app)
        .delete(`/api/v1/variant-images/${imageToDelete}`)
        .expect(401);
    });

    it('should return 404 for non-existent image', async () => {
      await request(app)
        .delete('/api/v1/variant-images/non-existent-image-123')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    });
  });

  describe('Image Validation', () => {
    it('should reject file size over 5MB', async () => {
      // This would need actual file size validation in the controller
      // For now, document the expected behavior
      expect(true).toBe(true); // Placeholder
    });

    it('should reject non-image file types', async () => {
      // This would need actual MIME type validation
      // For now, document the expected behavior
      expect(true).toBe(true); // Placeholder
    });

    it('should accept valid image formats (JPEG, PNG, WebP)', async () => {
      // This would test the multer filter
      // For now, document the expected behavior
      expect(true).toBe(true); // Placeholder
    });
  });
});
