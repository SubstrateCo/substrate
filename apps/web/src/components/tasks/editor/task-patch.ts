import type { TaskDraft } from "../types";

export function newTaskFields(
  draft: TaskDraft,
  editable: (id: string) => boolean,
  configured = false,
) {
  const { title, description, status, priority, dueDate, assigneeActorEntityId, labelIds } = draft;
  if (!editable("title")) return;
  if (description && !editable("description")) return;
  if (!configured && status !== "not_started" && !editable("status")) return;
  if (priority !== "none" && !editable("priority")) return;
  if (dueDate && !editable("dueDate")) return;
  if (assigneeActorEntityId && !editable("assigneeActorEntityId")) return;
  return {
    title,
    labelIds,
    ...(editable("description") && { description }),
    ...(!configured && editable("status") && { status }),
    ...(editable("priority") && { priority }),
    ...(editable("dueDate") && { dueDate }),
    ...(editable("assigneeActorEntityId") && { assigneeActorEntityId }),
  };
}

export function changedTaskFields(
  current: Pick<TaskDraft, "title" | "description">,
  draft: Pick<TaskDraft, "title" | "description">,
): Partial<Pick<TaskDraft, "title" | "description">> {
  return {
    ...(current.title !== draft.title && { title: draft.title }),
    ...(current.description !== draft.description && { description: draft.description }),
  };
}
