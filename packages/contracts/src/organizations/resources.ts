import { organizationWorkspace } from "./input";
import { z } from "zod";

export const managedResourceTypes = ["project", "account", "deal", "table", "interface"] as const;
export type ManagedResourceType = (typeof managedResourceTypes)[number];
export const resourceActions = ["archive", "restore", "delete"] as const;
export type ResourceAction = (typeof resourceActions)[number];

export interface ManagedResource {
  entityId: string;
  type: ManagedResourceType;
  name: string;
  archived: boolean;
}

export const manageResource = organizationWorkspace.extend({
  entityId: z.uuid(),
  type: z.enum(managedResourceTypes),
  action: z.enum(resourceActions),
});

export const resourceTypeLabels: Record<ManagedResourceType, string> = {
  project: "Project",
  account: "Account",
  deal: "Deal",
  table: "Table",
  interface: "Interface",
};
export const resourceActionLabels: Record<ResourceAction, string> = {
  archive: "Archive",
  restore: "Restore",
  delete: "Delete",
};

export function managedResourceActions(
  resource: Pick<ManagedResource, "type" | "archived">,
): ResourceAction[] {
  switch (resource.type) {
    case "project":
      return resource.archived ? ["restore", "delete"] : ["archive"];
    case "account":
    case "deal":
      return [resource.archived ? "restore" : "archive"];
    case "table":
    case "interface":
      return ["delete"];
  }
}
