import type { Task, TaskDraft } from "../types";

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
  current: TaskDraft | (Task & Pick<TaskDraft, "description">),
  draft: TaskDraft | (Task & Pick<TaskDraft, "description">),
): Partial<TaskDraft> {
  const fields = [
    "title",
    "description",
    "status",
    "priority",
    "assigneeActorEntityId",
    "dueDate",
  ] as const;
  const changes: Partial<TaskDraft> = Object.fromEntries(
    fields.flatMap((key) => (current[key] !== draft[key] ? [[key, draft[key]]] : [])),
  );
  if (
    "variant" in draft &&
    draft.variant &&
    JSON.stringify(draft.variant) !==
      JSON.stringify("variant" in current ? current.variant : undefined)
  )
    changes.variant = draft.variant;
  if (draft.extensions && "expectedVersion" in draft.extensions)
    changes.extensions = draft.extensions;
  return changes;
}
