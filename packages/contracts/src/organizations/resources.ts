import { recordTypesWith } from "../records/registry.ts";
import { workspaceInput } from "../workspace.ts";
import { z } from "zod";

export const managedResourceTypes = recordTypesWith("managed", true);
export type ManagedResourceType = (typeof managedResourceTypes)[number];
const resourceActions = ["archive", "restore", "delete"] as const;
export type ResourceAction = (typeof resourceActions)[number];

export interface ManagedResource {
  entityId: string;
  type: ManagedResourceType;
  name: string;
  archived: boolean;
}

export const manageResource = workspaceInput.extend({
  entityId: z.uuid(),
  type: z.enum(managedResourceTypes),
  action: z.enum(resourceActions),
});

export const resourceActionLabels: Record<ResourceAction, string> = {
  archive: "Archive",
  restore: "Restore",
  delete: "Delete",
};

export function managedResourceActions(
  resource: Pick<ManagedResource, "type" | "archived">,
): ResourceAction[] {
  switch (resource.type) {
    case "channel":
      return [resource.archived ? "restore" : "archive", "delete"];
    case "project":
      return resource.archived ? ["restore", "delete"] : ["archive"];
    case "deal":
      return [resource.archived ? "restore" : "archive"];
    case "table":
    case "interface":
      return ["delete"];
  }
}
