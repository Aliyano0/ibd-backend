import { Prisma } from '@prisma/client';

// Import Decimal type from Prisma
type Decimal = Prisma.Decimal;

/**
 * Type definitions for common Prisma operations
 */

// Prisma Middleware types
export type PrismaMiddlewareParams = {
  model?: string;
  action: string;
  args: Record<string, unknown>;
  dataPath: string[];
  runInTransaction: boolean;
};

export type PrismaMiddlewareNext = (params: PrismaMiddlewareParams) => Promise<unknown>;

// Prisma Error types
export interface PrismaClientKnownRequestError extends Error {
  code: string;
  meta?: {
    target?: string[];
    field_name?: string;
    [key: string]: unknown;
  };
  clientVersion: string;
}

// Zod Error types
export interface ZodIssue {
  path: (string | number)[];
  message: string;
  code: string;
}

export interface ZodError extends Error {
  issues: ZodIssue[];
  errors: ZodIssue[];
}

// Dynamic where clause types for services
export type ProductWhereInput = Prisma.ProductWhereInput;
export type OrderWhereInput = Prisma.OrderWhereInput;
export type ReviewWhereInput = Prisma.ReviewWhereInput;
export type UserWhereInput = Prisma.UserWhereInput;

// Dynamic update data types
export type ProductUpdateInput = Prisma.ProductUpdateInput;
export type OrderUpdateInput = Prisma.OrderUpdateInput;
export type ReviewUpdateInput = Prisma.ReviewUpdateInput;
export type UserUpdateInput = Prisma.UserUpdateInput;

// Order by types
export type ProductOrderByInput = Prisma.ProductOrderByWithRelationInput;

// Product with relations type (for badge attachment)
export type ProductWithRelations = Prisma.ProductGetPayload<{
  include: {
    images: true;
    reviews: true;
    categories: { include: { category: true } };
  };
}>;

// Simplified product type for badge calculation - accepts any object with required fields
export interface ProductForBadges {
  id: string;
  price: number | Decimal;
  originalPrice: number | Decimal | null;
  stockQuantity: number;
  createdAt: Date;
  totalReviews?: number;
  badges?: string[];
  [key: string]: any; // Allow additional Prisma relation fields
}

// Google OAuth types
export interface GoogleAuthOptions {
  access_type: 'offline' | 'online';
  scope: string[];
  prompt?: 'consent' | 'select_account' | 'none';
  state?: string;
  [key: string]: any; // Allow additional Google OAuth properties
}

export interface GoogleTokenResponse {
  access_token: string;
  refresh_token?: string;
  scope: string;
  token_type: string;
  id_token?: string;
  expiry_date: number;
}

export interface GoogleUserInfo {
  id: string;
  email: string;
  verified_email: boolean;
  name: string;
  given_name?: string;
  family_name?: string;
  picture?: string;
  locale?: string;
}

// Cloudinary AI Vision types
export interface CloudinaryAIVisionTag {
  tag?: string;
  name?: string;
  confidence?: number;
}

export interface CloudinaryAIVisionAnswer {
  answer: string;
  confidence?: number;
}

export interface CloudinaryAIVisionResult {
  data: {
    tags?: CloudinaryAIVisionTag[];
    answers?: CloudinaryAIVisionAnswer[];
  };
}

// Zod error formatting
export interface FormattedZodError {
  field: string;
  message: string;
}

// Product with images (for controllers)
export interface ProductImage {
  id: string;
  url: string;
  publicId: string;
  altText?: string | null;
  isPrimary: boolean;
}
