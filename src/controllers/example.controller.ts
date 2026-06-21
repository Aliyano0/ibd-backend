/**
 * Example Controller Template
 * Controllers handle HTTP requests and responses
 * They should be thin - business logic belongs in services
 */

import type { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendCreated } from '@utils/response.js';

/**
 * GET /api/v1/example
 * Get all examples with pagination
 */
export const getExamples = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // TODO: Call service layer
    // const result = await exampleService.getAll(req.query);

    sendSuccess(res, [], 'Examples retrieved successfully');
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/example/:id
 * Get single example by ID
 */
export const getExampleById = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { id } = req.params;

    // TODO: Call service layer
    // const result = await exampleService.getById(id);

    sendSuccess(res, { id }, 'Example retrieved successfully');
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/example
 * Create new example
 */
export const createExample = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const data = req.body;

    // TODO: Call service layer
    // const result = await exampleService.create(data);

    sendCreated(res, data, 'Example created successfully');
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/v1/example/:id
 * Update example
 */
export const updateExample = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { id } = req.params;
    const data = req.body;

    // TODO: Call service layer
    // const result = await exampleService.update(id, data);

    sendSuccess(res, { id, ...data }, 'Example updated successfully');
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/v1/example/:id
 * Delete example
 */
export const deleteExample = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { id } = req.params;

    // TODO: Call service layer
    // await exampleService.delete(id);

    sendSuccess(res, { id }, 'Example deleted successfully');
  } catch (error) {
    next(error);
  }
};
