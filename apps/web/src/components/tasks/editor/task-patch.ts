import type { Task, TaskDraft } from "../types";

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
