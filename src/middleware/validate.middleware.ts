import type { Request, Response, NextFunction } from "express";
import { ZodError, type ZodTypeAny } from "zod";
import { ValidationError } from "@utils/errors.js";

/**
 * Zod validation middleware factory
 * Validates request body, query, or params against Zod schemas.
 *
 * **The body is replaced with the schema's cleaned output**, so handlers only ever see fields the
 * schema declares, with its defaults, trimming and transforms applied (e.g. order phone numbers in
 * `+92…` form). Unknown fields are dropped (Zod object default) — this closes mass-assignment holes
 * such as an extra `userId` reaching a Prisma `create`. Because of this, **a handler can read only
 * what its schema declares**: add a field to the schema before reading it from `req.body`.
 *
 * Query and params are validated but deliberately **left as the raw strings** the services expect:
 * Zod's `coerce.boolean()` turns `"false"` into `true`, and several services compare against the
 * literal strings (`includeInactive !== 'true'`), so substituting coerced values would change behaviour.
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
        req.body = await schemas.body.parseAsync(req.body);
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
          field: err.path.join("."),
          message: err.message,
        }));
        next(new ValidationError("Validation failed", details));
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
