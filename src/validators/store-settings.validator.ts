import { z } from 'zod';

/** Admin → Features: turn a feature on/off and/or change its number (e.g. the gift-wrap fee). */
export const updateFeatureSchema = z
  .object({
    enabled: z.boolean().optional(),
    settingValue: z.number().finite().optional(),
  })
  .strict()
  .refine((v) => v.enabled !== undefined || v.settingValue !== undefined, {
    message: 'Provide "enabled" and/or "settingValue"',
  });

export type UpdateFeatureData = z.infer<typeof updateFeatureSchema>;
