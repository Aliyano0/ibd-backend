import { z } from 'zod';

// Order Validators

export const createOrderSchema = z.object({
  shippingAddress: z.object({
    fullName: z.string().min(1, 'Full name is required'),
    phoneNumber: z.string().min(10, 'Valid phone number is required'),
    addressLine1: z.string().min(1, 'Address line 1 is required'),
    addressLine2: z.string().optional(),
    city: z.string().min(1, 'City is required'),
    state: z.string().min(1, 'State is required'),
    postalCode: z.string().min(1, 'Postal code is required'),
    country: z.string().default('Pakistan'),
  }),
  billingAddress: z
    .object({
      fullName: z.string().min(1, 'Full name is required'),
      phoneNumber: z.string().min(10, 'Valid phone number is required'),
      addressLine1: z.string().min(1, 'Address line 1 is required'),
      addressLine2: z.string().optional(),
      city: z.string().min(1, 'City is required'),
      state: z.string().min(1, 'State is required'),
      postalCode: z.string().min(1, 'Postal code is required'),
      country: z.string().default('Pakistan'),
    })
    .optional(),
  paymentMethod: z.enum(['COD', 'BANK_TRANSFER'], {
    message: 'Payment method must be COD or BANK_TRANSFER',
  }),
  notes: z.string().optional(),
  sameAsShipping: z.boolean().optional().default(false),

  // Guest checkout fields
  guestEmail: z.string().email('Valid email is required').optional(),
  guestPhone: z.string().min(10, 'Valid phone number is required').optional(),
  guestFullName: z.string().min(1, 'Full name is required').optional(),

  // Cart items for guest orders (no DB cart)
  items: z.array(z.object({
    productId: z.string().min(1, 'Product ID is required'),
    variantId: z.string().optional(),
    quantity: z.number().int().positive('Quantity must be positive'),
  })).optional(),

  // Optional account creation during checkout
  createAccount: z.boolean().optional().default(false),
  password: z.string().min(8, 'Password must be at least 8 characters').optional(),

  // Shipping and promo code (for security validation)
  shippingMethodId: z.string().optional(), // Will become required in next phase
  promoCode: z.string().max(50).optional(),
  expectedTotal: z.number().positive().optional(), // For price verification

  // Honeypot field for bot detection
  _honeypot: z.string().optional(),
});

export const updateOrderStatusSchema = z.object({
  status: z.enum(
    ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REFUNDED'],
    {
      message:
        'Status must be one of: PENDING, CONFIRMED, PROCESSING, SHIPPED, DELIVERED, CANCELLED, REFUNDED',
    },
  ),
  notes: z.string().optional(),
});

export const cancelOrderSchema = z.object({
  reason: z.string().min(1, 'Cancellation reason is required'),
});

export const orderQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(10),
  status: z
    .enum(['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REFUNDED'])
    .optional(),
  userId: z.string().optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional(),
  sortBy: z.string().optional().default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
});

// Type exports
export type CreateOrderData = z.infer<typeof createOrderSchema>;
export type UpdateOrderStatusData = z.infer<typeof updateOrderStatusSchema>;
export type CancelOrderData = z.infer<typeof cancelOrderSchema>;
export type OrderQueryData = z.infer<typeof orderQuerySchema>;

export const trackOrderSchema = z.object({
  email: z.string().email('Valid email is required'),
  orderNumber: z.string().min(1, 'Order number is required'),
});

export type TrackOrderData = z.infer<typeof trackOrderSchema>;
