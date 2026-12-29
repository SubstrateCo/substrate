import { z } from "zod";

export const releaseHighlightSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(400),
    media: z
      .object({
        type: z.enum(["image", "video"]),
        src: z.url({ protocol: /^https$/ }).max(2048),
        alt: z.string().trim().min(1).max(160).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const releaseHighlightsSchema = z.array(releaseHighlightSchema).max(5);
export type ReleaseHighlight = z.infer<typeof releaseHighlightSchema>;
