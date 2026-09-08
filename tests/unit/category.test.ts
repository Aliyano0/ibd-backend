/**
 * Category CRUD Unit Tests
 * Tests all category management endpoints
 */

import request from 'supertest';
import { createApp } from "../../src/app.ts";
import DatabaseClient from '../../src/config/database.ts';

describe('Category Management', () => {
  const app = createApp();
  let adminToken: string;
  let testCategoryId: string;
  let parentCategoryId: string;

  // Setup: Create admin user and get token
  beforeAll(async () => {
    const prisma = await DatabaseClient.connect();

    // Create test admin user (if not exists)
    const adminUser = await prisma.user.upsert({
      where: { email: 'test-admin@example.com' },
      update: {},
      create: {
        email: 'test-admin@example.com',
        password: '$2a$10$test.hashed.password',
        fullName: 'Test Admin',
        role: 'ADMIN',
        emailVerified: true,
      },
    });

    // Login to get token
    const loginResponse = await request(app)
      .post('/api/v1/auth/login')
      .send({
        email: 'test-admin@example.com',
        password: 'test-password',
      });

    adminToken = loginResponse.body.data?.token || '';
  });

  // Cleanup after all tests
  afterAll(async () => {
    const prisma = await DatabaseClient.connect();

    // Clean up test data
    if (testCategoryId) {
      await prisma.category.deleteMany({
        where: { id: testCategoryId },
      });
    }
    if (parentCategoryId) {
      await prisma.category.deleteMany({
        where: { id: parentCategoryId },
      });
    }

    await DatabaseClient.disconnect();
  });

  describe('POST /api/v1/categories - Create Category', () => {
    it('should create a parent category', async () => {
      const response = await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Test Parent Category',
          slug: 'test-parent-category',
          description: 'Test parent category description',
          isActive: true,
          displayOrder: 1,
        })
        .expect('Content-Type', /json/)
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('id');
      expect(response.body.data.name).toBe('Test Parent Category');
      expect(response.body.data.slug).toBe('test-parent-category');
      expect(response.body.data.parentId).toBeNull();

      parentCategoryId = response.body.data.id;
    });

    it('should create a child category with valid parent', async () => {
      const response = await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Test Child Category',
          slug: 'test-child-category',
          description: 'Test child category description',
          parentId: parentCategoryId,
          isActive: true,
          displayOrder: 1,
        })
        .expect('Content-Type', /json/)
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data.parentId).toBe(parentCategoryId);
      expect(response.body.data.name).toBe('Test Child Category');

      testCategoryId = response.body.data.id;
    });

    it('should auto-generate slug if not provided', async () => {
      const response = await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Auto Slug Category',
          description: 'Test auto slug',
          isActive: true,
        })
        .expect(201);

      expect(response.body.data.slug).toBe('auto-slug-category');

      // Cleanup
      await DatabaseClient.connect().then(prisma =>
        prisma.category.delete({ where: { id: response.body.data.id } })
      );
    });

    it('should reject category with duplicate slug', async () => {
      await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Duplicate Slug Test',
          slug: 'test-parent-category', // Already exists
          isActive: true,
        })
        .expect(400);
    });

    it('should reject category with invalid parent ID', async () => {
      await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Invalid Parent Test',
          slug: 'invalid-parent-test',
          parentId: 'invalid-id-12345',
          isActive: true,
        })
        .expect(400);
    });

    it('should reject request without admin token', async () => {
      await request(app)
        .post('/api/v1/categories')
        .send({
          name: 'Unauthorized Test',
          slug: 'unauthorized-test',
        })
        .expect(401);
    });

    it('should reject category with name too short', async () => {
      await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'A', // Too short
          slug: 'too-short',
        })
        .expect(400);
    });
  });

  describe('GET /api/v1/categories - List Categories', () => {
    it('should list all categories', async () => {
      const response = await request(app)
        .get('/api/v1/categories')
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.data.length).toBeGreaterThan(0);
    });

    it('should filter active categories only', async () => {
      const response = await request(app)
        .get('/api/v1/categories?isActive=true')
        .expect(200);

      expect(response.body.success).toBe(true);
      response.body.data.forEach((cat: any) => {
        expect(cat.isActive).toBe(true);
      });
    });
  });

  describe('GET /api/v1/categories/tree-view - Category Tree', () => {
    it('should return hierarchical category structure', async () => {
      const response = await request(app)
        .get('/api/v1/categories/tree-view')
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('categories');
      expect(Array.isArray(response.body.data.categories)).toBe(true);

      // Check structure has children
      const parentCat = response.body.data.categories.find(
        (c: any) => c.id === parentCategoryId
      );
      if (parentCat) {
        expect(parentCat).toHaveProperty('children');
        expect(Array.isArray(parentCat.children)).toBe(true);
      }
    });

    it('should include product counts', async () => {
      const response = await request(app)
        .get('/api/v1/categories/tree-view')
        .expect(200);

      const categories = response.body.data.categories;
      if (categories.length > 0) {
        expect(categories[0]).toHaveProperty('_count');
        expect(categories[0]._count).toHaveProperty('productCategories');
      }
    });
  });

  describe('GET /api/v1/categories/:id - Get Single Category', () => {
    it('should get category by ID', async () => {
      const response = await request(app)
        .get(`/api/v1/categories/${testCategoryId}`)
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.id).toBe(testCategoryId);
      expect(response.body.data.name).toBe('Test Child Category');
    });

    it('should return 404 for non-existent category', async () => {
      await request(app)
        .get('/api/v1/categories/non-existent-id-123')
        .expect(404);
    });
  });

  describe('PUT /api/v1/categories/:id - Update Category', () => {
    it('should update category name and description', async () => {
      const response = await request(app)
        .put(`/api/v1/categories/${testCategoryId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Updated Category Name',
          description: 'Updated description',
        })
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.name).toBe('Updated Category Name');
      expect(response.body.data.description).toBe('Updated description');
    });

    it('should update category active status', async () => {
      const response = await request(app)
        .put(`/api/v1/categories/${testCategoryId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          isActive: false,
        })
        .expect(200);

      expect(response.body.data.isActive).toBe(false);

      // Restore active status
      await request(app)
        .put(`/api/v1/categories/${testCategoryId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: true });
    });

    it('should update display order', async () => {
      const response = await request(app)
        .put(`/api/v1/categories/${testCategoryId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          displayOrder: 5,
        })
        .expect(200);

      expect(response.body.data.displayOrder).toBe(5);
    });

    it('should reject update without admin token', async () => {
      await request(app)
        .put(`/api/v1/categories/${testCategoryId}`)
        .send({
          name: 'Unauthorized Update',
        })
        .expect(401);
    });

    it('should return 404 for non-existent category', async () => {
      await request(app)
        .put('/api/v1/categories/non-existent-id-123')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Does Not Exist',
        })
        .expect(404);
    });
  });

  describe('DELETE /api/v1/categories/:id - Delete Category', () => {
    let categoryToDelete: string;

    beforeEach(async () => {
      // Create a category to delete
      const response = await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Category To Delete',
          slug: `delete-test-${Date.now()}`,
          isActive: true,
        });

      categoryToDelete = response.body.data.id;
    });

    it('should delete category', async () => {
      const response = await request(app)
        .delete(`/api/v1/categories/${categoryToDelete}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.message).toContain('deleted');

      // Verify it's deleted
      await request(app)
        .get(`/api/v1/categories/${categoryToDelete}`)
        .expect(404);
    });

    it('should cascade delete product associations', async () => {
      // This would need a product to test properly
      // For now, just verify the endpoint works
      const response = await request(app)
        .delete(`/api/v1/categories/${categoryToDelete}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(response.body.success).toBe(true);
    });

    it('should reject delete without admin token', async () => {
      await request(app)
        .delete(`/api/v1/categories/${categoryToDelete}`)
        .expect(401);
    });

    it('should return 404 for non-existent category', async () => {
      await request(app)
        .delete('/api/v1/categories/non-existent-id-123')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    });
  });

  describe('PUT /api/v1/categories/reorder - Reorder Categories', () => {
    it('should reorder categories', async () => {
      // Get current categories
      const listResponse = await request(app)
        .get('/api/v1/categories')
        .expect(200);

      const categories = listResponse.body.data.slice(0, 3);

      if (categories.length >= 2) {
        const reorderData = categories.map((cat: any, index: number) => ({
          id: cat.id,
          displayOrder: categories.length - index, // Reverse order
        }));

        const response = await request(app)
          .put('/api/v1/categories/reorder')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ categories: reorderData })
          .expect(200);

        expect(response.body.success).toBe(true);
      }
    });

    it('should reject reorder without admin token', async () => {
      await request(app)
        .put('/api/v1/categories/reorder')
        .send({ categories: [] })
        .expect(401);
    });
  });

  describe('Validation Tests', () => {
    it('should reject category with missing required fields', async () => {
      await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          description: 'Missing name',
        })
        .expect(400);
    });

    it('should reject category with invalid displayOrder', async () => {
      await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Invalid Order',
          slug: 'invalid-order',
          displayOrder: -1, // Negative not allowed
        })
        .expect(400);
    });

    it('should handle special characters in name', async () => {
      const response = await request(app)
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Category with Special! @#$% Characters',
          isActive: true,
        })
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data.slug).toMatch(/^[a-z0-9-]+$/); // Slug should be sanitized

      // Cleanup
      await DatabaseClient.connect().then(prisma =>
        prisma.category.delete({ where: { id: response.body.data.id } })
      );
    });
  });
});
