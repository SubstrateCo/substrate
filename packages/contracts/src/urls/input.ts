import { organizationId } from "../workspace.ts";
import { z } from "zod";

export const conversationLinksInput = z.object({
  organizationId,
  conversationId: z.uuid(),
  beforeMessageId: z.uuid().optional(),
});

/** The most links one title request names: the server fetches at most this many pages at once. */
export const linkMetadataLimit = 32;

/** The links shown together, such as those of one history page. */
export const linkMetadataInput = z.object({
  organizationId,
  hrefs: z
    .array(z.url({ protocol: /^https?$/ }).max(4000))
    .min(1)
    .max(linkMetadataLimit),
});
