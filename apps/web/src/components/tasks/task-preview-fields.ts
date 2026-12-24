import { createContext, useContext } from "react";

import { taskDisplayFields } from "./task-fields";

const hidden = taskDisplayFields(() => false);
export const TaskPreviewFields = createContext(hidden);
export const useTaskPreviewFields = () => useContext(TaskPreviewFields);

export function taskPreview<T extends { kind: string; locationTitle?: string; status?: string }>(
  item: T,
  display: typeof hidden,
) {
  if (item.kind !== "task") return item;
  return {
    ...item,
    locationTitle: display.project ? item.locationTitle : undefined,
    status: display.status ? item.status : undefined,
  };
}
