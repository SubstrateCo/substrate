import { useCallback, useState, type ReactNode } from "react";

import { RequestTaskPreview, TaskPreviewFields } from "./task-preview-fields";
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
  // Keep one live permission observer after the first preview, even across page switches.
  const [requested, setRequested] = useState(false);
  const request = useCallback(() => setRequested(true), []);
  const fields = useFieldAvailability(
    { organizationId, userId, objectKey: "task" },
    enabled && requested,
  );
  const display = useTaskDisplay((id) => fields.status === "ready" && fields.supports(id));
  return (
    <RequestTaskPreview value={enabled && !requested ? request : undefined}>
      <TaskPreviewFields value={display}>{children}</TaskPreviewFields>
    </RequestTaskPreview>
  );
}
