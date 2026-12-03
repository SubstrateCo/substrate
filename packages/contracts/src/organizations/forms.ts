import type { OrganizationRole } from "../auth/permissions.ts";
import { z } from "zod";

export const createOrganizationFormSchema = z.object({
  name: z.string().trim().min(1, "Enter a workspace name."),
  slug: z
    .string()
    .trim()
    .min(1, "Enter a workspace slug.")
    .regex(
      /^[a-z0-9]+(-[a-z0-9]+)*$/,
      "Use lowercase letters, numbers, and single hyphens between words.",
    ),
});

export const invitationFormSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Enter an email address to invite.")
    .pipe(z.email("Enter a complete email address, like name@company.com.")),
  role: z.custom<OrganizationRole>(),
});
