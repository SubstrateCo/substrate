import { createContext, useContext, useEffect } from "react";

import { taskDisplayFields } from "./task-fields";

const hidden = taskDisplayFields(() => false);
export const TaskPreviewFields = createContext(hidden);
export const RequestTaskPreview = createContext<(() => void) | undefined>(undefined);

export function useTaskPreviewFields(needed = true) {
  const request = useContext(RequestTaskPreview);
  useEffect(() => {
    if (needed) request?.();
  }, [needed, request]);
  return useContext(TaskPreviewFields);
}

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
