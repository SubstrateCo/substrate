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
  const { status, assignee, parent, project, priority, dueDate, description } =
    taskDisplayFields(read);
  const display = useMemo(
    () => ({ status, assignee, parent, project, priority, dueDate, description }),
    [status, assignee, parent, project, priority, dueDate, description],
  );
  return { display, read, editable, fields };
}
