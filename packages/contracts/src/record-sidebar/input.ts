import { recordTypesWith } from "../records/registry";
import { organizationId } from "../workspace";
import { z } from "zod";

const scope = {
  organizationId,
  entityType: z.enum(recordTypesWith("sidebarGroups", true)),
};
export type RecordSidebarType = z.infer<typeof scope.entityType>;
const name = z.string().trim().min(1).max(80);
export const recordSidebarRequest = z.object(scope);
export const recordSidebarMutation = z.discriminatedUnion("action", [
  z.object({ ...scope, action: z.literal("create"), name, entityId: z.uuid().optional() }),
  z.object({ ...scope, action: z.literal("rename"), sectionId: z.uuid(), name }),
  z.object({ ...scope, action: z.literal("delete"), sectionId: z.uuid() }),
  z.object({
    ...scope,
    action: z.literal("reorder"),
    sectionIds: z.array(z.uuid()).max(50),
  }),
  z.object({
    ...scope,
    action: z.literal("place"),
    entityId: z.uuid(),
    sectionId: z.uuid().nullable(),
    afterEntityId: z.uuid().nullable(),
  }),
]);
