import type { Request, Response, NextFunction } from 'express';
import { ZodError, type ZodTypeAny } from 'zod';
import { ValidationError } from '@utils/errors.js';

/**
 * Zod validation middleware factory
 * Validates request body, query, or params against Zod schemas
 */
export const validate = (schemas: {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}) => {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      // Validate body if schema provided
      if (schemas.body) {
        await schemas.body.parseAsync(req.body);
      }

      // Validate query if schema provided
      if (schemas.query) {
        await schemas.query.parseAsync(req.query);
      }

      // Validate params if schema provided
      if (schemas.params) {
        await schemas.params.parseAsync(req.params);
      }

      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const details = error.issues.map((err) => ({
          field: err.path.join('.'),
          message: err.message,
        }));
        next(new ValidationError('Validation failed', details));
      } else {
        next(error);
      }
    }
  };
};

/**
 * Validate request body
 */
export const validateBody = (schema: ZodTypeAny) => validate({ body: schema });

/**
 * Validate query parameters
 */
export const validateQuery = (schema: ZodTypeAny) => validate({ query: schema });

/**
 * Validate URL parameters
 */
export const validateParams = (schema: ZodTypeAny) => validate({ params: schema });
