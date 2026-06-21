/**
 * Example Service Template
 * Services contain business logic and interact with the database
 * Keep controllers thin by moving logic here
 */

// import { prisma } from '@/src/config/database.js';
import { NotFoundError, ConflictError } from '@/src/utils/errors.js';
import { parsePagination, generatePaginationMeta } from '@/src/utils/pagination.js';

interface ExampleData {
  name: string;
  description?: string;
}

interface GetAllParams {
  page?: number;
  limit?: number;
  search?: string;
}

/**
 * Get all examples with pagination and search
 */
export const getAll = async (params: GetAllParams) => {
  const { page, limit } = parsePagination(params);
  const { search } = params;

  // Build where clause (will be used when Prisma queries are implemented)
  // const where = search
  //   ? {
  //       OR: [
  //         { name: { contains: search, mode: 'insensitive' as const } },
  //         { description: { contains: search, mode: 'insensitive' as const } },
  //       ],
  //     }
  //   : {};

  // TODO: Replace with actual Prisma query
  // const [examples, total] = await prisma.$transaction([
  //   prisma.example.findMany({
  //     where,
  //     skip,
  //     take: limit,
  //     orderBy: { createdAt: 'desc' },
  //   }),
  //   prisma.example.count({ where }),
  // ]);

  // Suppress unused variable warning
  void search;

  const examples: unknown[] = [];
  const total = 0;

  const meta = generatePaginationMeta(page, limit, total);

  return { data: examples, meta };
};

/**
 * Get example by ID
 */
export const getById = async (_id: string) => {
  // TODO: Replace with actual Prisma query
  // const example = await prisma.example.findUnique({
  //   where: { id: _id },
  // });

  const example = null;

  if (!example) {
    throw new NotFoundError('Example not found');
  }

  return example;
};

/**
 * Create new example
 */
export const create = async (data: ExampleData) => {
  // Check if already exists
  // const existing = await prisma.example.findFirst({
  //   where: { name: data.name },
  // });

  const existing = null;

  if (existing) {
    throw new ConflictError('Example with this name already exists');
  }

  // TODO: Replace with actual Prisma query
  // const example = await prisma.example.create({
  //   data,
  // });

  return data;
};

/**
 * Update example
 */
export const update = async (id: string, data: Partial<ExampleData>) => {
  // Check if exists
  await getById(id);

  // TODO: Replace with actual Prisma query
  // const example = await prisma.example.update({
  //   where: { id },
  //   data,
  // });

  return { id, ...data };
};

/**
 * Delete example
 */
export const deleteById = async (id: string) => {
  // Check if exists
  await getById(id);

  // TODO: Replace with actual Prisma query
  // await prisma.example.delete({
  //   where: { id },
  // });

  return true;
};
