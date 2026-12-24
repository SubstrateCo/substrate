import type { ChangeObjectFieldAvailability } from "@substrate/contracts/objects/fields";

type NativePolicy = "structural" | "workflow" | "supported";
const policies: Record<
  ChangeObjectFieldAvailability["objectKey"],
  ReadonlyMap<string, NativePolicy>
> = {
  task: new Map([
    ["status", "workflow"],
    ["assigneeActorEntityId", "structural"],
    ["projectEntityId", "structural"],
    ["parentTaskEntityId", "structural"],
    ["description", "supported"],
    ["priority", "supported"],
    ["dueDate", "supported"],
  ]),
  project: new Map([
    ["archivedByActorEntityId", "structural"],
    ["description", "supported"],
  ]),
  contact: new Map([["notes", "supported"]]),
  company: new Map([
    ["summary", "supported"],
    ["website", "supported"],
    ["domain", "supported"],
  ]),
  contact_interaction: new Map<string, NativePolicy>(),
};

/** A native binding stays installed even when its optional value is unavailable. */
export function nativeFieldRetirementPolicy(
  objectKey: ChangeObjectFieldAvailability["objectKey"],
  fieldId: string,
) {
  return policies[objectKey].get(fieldId) ?? "unsupported";
}
