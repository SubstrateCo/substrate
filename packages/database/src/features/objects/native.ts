import type { AppId } from "@substrate/contracts/apps";
import { requiredAppsForEntityType } from "@substrate/contracts/apps";

import { interactionObject } from "../../core/contacts/interactions/objects";
import { companyObject, contactObject } from "../../core/contacts/objects";
import type { ObjectDefinition } from "../../core/objects";
import { calendarEventObject, calendarObject } from "../calendar/objects";
import { dealObject } from "../crm/deals/object";
import { fileObject } from "../files/objects";
import { interfaceObject } from "../interfaces/object";
import { projectObject } from "../projects/object";
import { taskObject } from "../tasks/object";

// Composition only: field metadata remains owned by each domain's live definition.
const nativeDefinitions = {
  company: companyObject,
  contact: contactObject,
  deal: dealObject,
  project: projectObject,
  task: taskObject,
  // Discovery has no record origin. Conservatively describe provider-owned event fields.
  contact_interaction: (organizationId: string) => interactionObject(organizationId, "provider"),
  calendar: calendarObject,
  calendar_event: calendarEventObject,
  interface: interfaceObject,
  file: (organizationId: string) => fileObject(organizationId, "file"),
  file_folder: (organizationId: string) => fileObject(organizationId, "file_folder"),
} satisfies Record<string, (organizationId: string) => ObjectDefinition>;

export function nativeObjectDefinitions(organizationId: string, enabled: readonly AppId[]) {
  return Object.entries(nativeDefinitions)
    .filter(([key]) => requiredAppsForEntityType(key).every((app) => enabled.includes(app)))
    .map(([, create]) => create(organizationId));
}

export function nativeObjectDefinition(
  organizationId: string,
  key: string,
  enabled: readonly AppId[],
) {
  const entry = Object.entries(nativeDefinitions).find(([name]) => name === key);
  if (!entry || !requiredAppsForEntityType(key).every((app) => enabled.includes(app)))
    return undefined;
  return entry[1](organizationId);
}
