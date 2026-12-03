import { skillRepositorySchema } from "../harness-runtime/skill-packages.ts";
import { z } from "zod";

/** The repository import field in the skill catalog. */
export const skillRepositoryFormSchema = z.object({
  repository: z
    .string()
    .refine(
      (value) => skillRepositorySchema.safeParse(value).success,
      "Use owner/repository, without a URL.",
    ),
});
