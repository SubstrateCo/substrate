import { organizationId } from "../workspace.ts";
import { z } from "zod";

export const contextRecordLink = z.object({
  organizationId,
  entityId: z.uuid(),
  otherEntityId: z.uuid(),
});
export type RecordLinkInput = z.output<typeof contextRecordLink>;
