import { useMemo } from "react";

import { taskDisplayFields } from "./task-fields";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useFieldAvailability } from "@/queries/objects/availability";

const taskCommands = new Set(["status", "assigneeActorEntityId"]);

export function useTaskFields(projectEntityId: string) {
  const { userId, organizationId } = useWorkspaceScope();
  const fields = useFieldAvailability({
    userId,
    organizationId,
    objectKey: "task",
    projectEntityId,
  });
  const read = (id: string) => fields.status === "ready" && fields.supports(id);
  const editable = (id: string) => {
    if (fields.status !== "ready" || !fields.supports(id)) return false;
    return taskCommands.has(id) || fields.supports(id, "write");
  };
  const display = useTaskDisplay(read);
  return { display, read, editable, fields };
}

export function useTaskDisplay(read: (id: string) => boolean) {
  const { status, assignee, parent, project, priority, dueDate, description } =
    taskDisplayFields(read);
  return useMemo(
    () => ({ status, assignee, parent, project, priority, dueDate, description }),
    [status, assignee, parent, project, priority, dueDate, description],
  );
}
