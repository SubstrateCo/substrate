import { taskStatusValues, type TaskStatus } from "@substrate/contracts/tasks";

import { z } from "zod";

const collapsedSections = z.partialRecord(z.enum(taskStatusValues), z.boolean());
const key = (projectEntityId: string) => `substrate:tasks:${projectEntityId}:collapsed-sections`;

export function readCollapsedSections(
  projectEntityId: string,
): Partial<Record<TaskStatus, boolean>> {
  try {
    return collapsedSections.parse(JSON.parse(localStorage.getItem(key(projectEntityId)) ?? "{}"));
  } catch {
    return {};
  }
}

export function saveCollapsedSections(
  projectEntityId: string,
  collapsed: Partial<Record<TaskStatus, boolean>>,
) {
  try {
    localStorage.setItem(key(projectEntityId), JSON.stringify(collapsed));
  } catch {
    // Sections still toggle when device storage is full or unavailable.
  }
}
