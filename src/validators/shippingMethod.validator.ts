import { z } from "zod";

// ============================================
// SHIPPING METHOD VALIDATORS
// ============================================

export const createShippingMethodSchema = z.object({
  name: z
    .string()
    .min(3, "Name must be at least 3 characters")
    .max(100, "Name must not exceed 100 characters"),
  code: z
    .string()
    .min(2, "Code must be at least 2 characters")
    .max(50, "Code must not exceed 50 characters")
    .regex(
      /^[a-z0-9_-]+$/,
      "Code must contain only lowercase letters, numbers, hyphens, and underscores",
    ),
  description: z.string().max(500, "Description too long").optional(),
  duration: z
    .string()
    .min(3, "Duration must be at least 3 characters")
    .max(100, "Duration must not exceed 100 characters"),
  baseCost: z.number().min(0, "Base cost must be non-negative").max(100000, "Base cost too high"),
  freeShippingThreshold: z
    .number()
    .min(0, "Free shipping threshold must be non-negative")
    .max(1000000, "Threshold too high")
    .optional()
    .nullable(),
  conditionalCost: z
    .number()
    .min(0, "Conditional cost must be non-negative")
    .max(100000, "Conditional cost too high")
    .optional()
    .nullable(),
  isActive: z.boolean().optional(),
  displayOrder: z.number().int().min(0).optional(),
});

/** Every field is optional; an update may also clear the two that a create can only leave out. */
export const updateShippingMethodSchema = createShippingMethodSchema.partial().extend({
  description: createShippingMethodSchema.shape.description.unwrap().nullable().optional(),
  displayOrder: createShippingMethodSchema.shape.displayOrder.unwrap().nullable().optional(),
});

// Type exports
export type CreateShippingMethodInput = z.infer<typeof createShippingMethodSchema>;
export type UpdateShippingMethodInput = z.infer<typeof updateShippingMethodSchema>;
