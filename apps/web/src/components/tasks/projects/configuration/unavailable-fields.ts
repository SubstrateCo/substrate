import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { createContext } from "react";

import type { TaskDisplayFields } from "../../task-fields";

// Keep saved definitions and placements in the draft. Only the field pickers and previews omit them.
export const UnavailableTaskFields = createContext<ReadonlySet<string>>(new Set());

export function unavailableTaskFields(
  saved: ProjectTaskConfiguration,
  display: TaskDisplayFields,
  read: (id: string) => boolean,
) {
  const ids = new Set(saved.fields.filter((field) => !read(field.id)).map((field) => field.id));
  for (const id of ["status", "priority", "assignee", "description", "dueDate"] as const)
    if (!display[id]) ids.add(id);
  if (!display.parent) ids.add("subtasks");
  if (!display.status) ids.add("blockers");
  return ids;
}
