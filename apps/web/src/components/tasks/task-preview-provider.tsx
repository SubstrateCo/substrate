import type { ReactNode } from "react";

import { TaskPreviewFields } from "./task-preview-fields";
import { useTaskDisplay } from "./use-task-fields";
import { useFieldAvailability } from "@/queries/objects/availability";

// Native fields retire workspace-wide. Project-owned extensions belong only in scoped inspectors.
export function TaskPreviewProvider({
  organizationId,
  userId,
  enabled,
  children,
}: {
  organizationId: string;
  userId: string;
  enabled: boolean;
  children: ReactNode;
}) {
  const fields = useFieldAvailability({ organizationId, userId, objectKey: "task" }, enabled);
  const display = useTaskDisplay((id) => fields.status === "ready" && fields.supports(id));
  return <TaskPreviewFields value={display}>{children}</TaskPreviewFields>;
}
