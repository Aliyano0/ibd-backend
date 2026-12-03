import { z } from "zod";

/** Shared date fields: a start and an optional end. */
const dateFields = {
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date().optional().nullable(),
};

const endAfterStart = (data: { startsAt: Date; endsAt?: Date | null | undefined }) =>
  !data.endsAt || data.endsAt > data.startsAt;

// ════════════════════════════════════════════════════════════════════════════════
// Campaign validators (spec 057)
// ════════════════════════════════════════════════════════════════════════════════

export const createCampaignSchema = z
  .object({
    name: z.string().trim().min(1, "Campaign name is required").max(120),
    slug: z
      .string()
      .trim()
      .min(1, "Slug is required")
      .max(80, "Slug is too long")
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens only"),
    title: z.string().max(200).optional().nullable(),
    intro: z.string().max(1000).optional().nullable(),
    heroImage: z.string().url("Hero image must be a valid URL").optional().nullable(),
    heroColor: z.string().max(20).optional().nullable(),
    bannerText: z.string().max(200).optional().nullable(),
    showOnHomepage: z.boolean().optional(),
    seoTitle: z.string().max(200).optional().nullable(),
    seoDescription: z.string().max(300).optional().nullable(),
    ...dateFields,
  })
  .refine(endAfterStart, {
    message: "End date must be after start date",
    path: ["endsAt"],
  });

export const updateCampaignSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    slug: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens only")
      .optional(),
    title: z.string().max(200).optional().nullable(),
    intro: z.string().max(1000).optional().nullable(),
    heroImage: z.string().url("Hero image must be a valid URL").optional().nullable(),
    heroColor: z.string().max(20).optional().nullable(),
    bannerText: z.string().max(200).optional().nullable(),
    showOnHomepage: z.boolean().optional(),
    seoTitle: z.string().max(200).optional().nullable(),
    seoDescription: z.string().max(300).optional().nullable(),
    startsAt: z.coerce.date().optional(),
    endsAt: z.coerce.date().optional().nullable(),
  })
  .refine(
    (data) =>
      data.startsAt === undefined ||
      data.endsAt === undefined ||
      data.endsAt === null ||
      data.endsAt > data.startsAt,
    {
      message: "End date must be after start date",
      path: ["endsAt"],
    },
  );

export const switchCampaignSchema = z.object({
  isActive: z.boolean(),
});

export const copyCampaignSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  slug: z
    .string()
    .trim()
    .min(1, "Slug is required")
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens only"),
});

// Type exports
export type CreateCampaignData = z.infer<typeof createCampaignSchema>;
export type UpdateCampaignData = z.infer<typeof updateCampaignSchema>;
export type SwitchCampaignData = z.infer<typeof switchCampaignSchema>;
export type CopyCampaignData = z.infer<typeof copyCampaignSchema>;
