/**
 * Example Validator Template
 * Use Zod for request validation schemas
 */

import { z } from 'zod';

/**
 * Validation schema for creating an example
 */
export const createExampleSchema = z.object({
  name: z.string().min(1, 'Name is required').max(100, 'Name must be less than 100 characters'),
  description: z.string().max(500, 'Description must be less than 500 characters').optional(),
  email: z.email('Invalid email format').optional(),
  age: z.number().int().min(0).max(150).optional(),
  isActive: z.boolean().optional().default(true),
});

/**
 * Validation schema for updating an example
 * All fields are optional for partial updates
 */
export const updateExampleSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
  email: z.email().optional(),
  age: z.number().int().min(0).max(150).optional(),
  isActive: z.boolean().optional(),
});

/**
 * Validation schema for query parameters
 */
export const queryExampleSchema = z.object({
  page: z.string().regex(/^\d+$/).transform(Number).optional(),
  limit: z.string().regex(/^\d+$/).transform(Number).optional(),
  search: z.string().optional(),
  sortBy: z.enum(['name', 'createdAt', 'updatedAt']).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
});

/**
 * Validation schema for ID parameter
 */
export const idParamSchema = z.object({
  id: z.uuid('Invalid ID format'),
});

// Export types inferred from schemas
export type CreateExampleInput = z.infer<typeof createExampleSchema>;
export type UpdateExampleInput = z.infer<typeof updateExampleSchema>;
export type QueryExampleInput = z.infer<typeof queryExampleSchema>;
export type IdParamInput = z.infer<typeof idParamSchema>;
