import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { AccessDeniedError } from "../../../errors";

/** A saved configuration can name fields on another object whose availability changed. */
export function requireConfigurationReplay(
  saved: ProjectTaskConfiguration,
  current: ProjectTaskConfiguration,
) {
  for (const field of saved.fields) {
    if (field.type !== "lookup" && field.type !== "people" && field.type !== "relation") continue;
    const visible = current.fields.find((item) => item.id === field.id);
    if (!visible || visible.type !== field.type) throw new AccessDeniedError();
    if (field.type === "lookup" && visible.type === "lookup") {
      if (
        visible.referenceFieldId !== field.referenceFieldId ||
        visible.targetFieldId !== field.targetFieldId
      )
        throw new AccessDeniedError();
    }
    if (field.type === "relation" && visible.type === "relation" && field.target !== visible.target)
      throw new AccessDeniedError();
  }
  for (const target of saved.lookupTargets ?? []) {
    const visible = current.lookupTargets?.find(
      (item) => item.referenceFieldId === target.referenceFieldId,
    );
    if (
      !visible ||
      target.fields.some((field) => !visible.fields.some((item) => item.id === field.id))
    )
      throw new AccessDeniedError();
  }
}
