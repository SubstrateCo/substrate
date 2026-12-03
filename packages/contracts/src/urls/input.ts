import { organizationId } from "../workspace.ts";
import { z } from "zod";

export const conversationLinksInput = z.object({
  organizationId,
  conversationId: z.uuid(),
  beforeMessageId: z.uuid().optional(),
});

export const linkMetadataInput = z.object({
  organizationId,
  href: z.url({ protocol: /^https?$/ }).max(4000),
});
