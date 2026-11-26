import { PAGINATION } from "./constants.js";

export interface PaginationParams {
  page?: number;
  limit?: number;
}

export interface PaginationResult {
  page: number;
  limit: number;
  skip: number;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/**
 * Parse and validate pagination parameters
 */
export const parsePagination = (params: PaginationParams): PaginationResult => {
  let page = params.page ? parseInt(String(params.page), 10) : PAGINATION.DEFAULT_PAGE;
  let limit = params.limit ? parseInt(String(params.limit), 10) : PAGINATION.DEFAULT_LIMIT;

  // Validate and sanitize
  page = isNaN(page) || page < 1 ? PAGINATION.DEFAULT_PAGE : page;
  limit =
    isNaN(limit) || limit < 1 ? PAGINATION.DEFAULT_LIMIT : Math.min(limit, PAGINATION.MAX_LIMIT);

  const skip = (page - 1) * limit;

  return { page, limit, skip };
};

/**
 * Generate pagination metadata
 */
export const generatePaginationMeta = (
  page: number,
  limit: number,
  total: number,
): PaginationMeta => {
  const totalPages = Math.ceil(total / limit);

  return {
    page,
    limit,
    total,
    totalPages,
  };
};
