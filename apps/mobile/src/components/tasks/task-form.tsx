import { taskPriorityValues, taskStatusValues, taskStatusLabels } from "@substrate/contracts/tasks";
import type { taskFields } from "@substrate/contracts/tasks/input";
import { assignableActors } from "@substrate/contracts/tasks/project-access";

import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { taskPriorityLabels } from "@/features/records/format";
import type { ProjectActor, ProjectTask } from "@/features/records/requests";
import { dateFieldValid, DateField, SelectField, TextField } from "@/features/records/ui/fields";
import { FormSheet } from "@/features/records/ui/sheet";
import type { z } from "zod";

export type TaskDraft = z.input<typeof taskFields>;

const unassigned = "unassigned";

export function TaskForm({
  task,
  parentTitle,
  place,
  initialStatus,
  actors,
  currentActorEntityId,
  pending,
  error,
  attachments,
  ready = true,
  onSubmit,
  onClose,
}: {
  task?: ProjectTask & Pick<TaskDraft, "description">;
  parentTitle?: string;
  /** Where a new task goes, such as "In Autumn launch". */
  place?: string;
  initialStatus?: TaskDraft["status"];
  actors: ProjectActor[];
  /** Offers "Assign to me" when the viewer can be assigned. */
  currentActorEntityId?: string | null;
  pending: boolean;
  error: Error | null;
  /** Files attached while the task is created. */
  attachments?: ReactNode;
  /** False while attachments upload. */
  ready?: boolean;
  onSubmit: (draft: TaskDraft) => void;
  onClose: () => void;
}) {
  const initial: TaskDraft = {
    title: task?.title ?? "",
    description: task?.description ?? "",
    status: task?.status ?? initialStatus ?? "not_started",
    priority: task?.priority ?? "none",
    assigneeActorEntityId: task?.assigneeActorEntityId ?? null,
    dueDate: task?.dueDate ?? null,
  };
  const [draft, setDraft] = useState(initial);
  const [due, setDue] = useState(initial.dueDate ?? "");
  const set = <K extends keyof TaskDraft>(key: K, value: TaskDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const dirty = JSON.stringify({ ...draft, dueDate: due || null }) !== JSON.stringify(initial);
  const title = draft.title.trim();
  const assignees = assignableActors({ actors }, initial.assigneeActorEntityId);
  const me = assignees.find((actor) => actor.entityId === currentActorEntityId);
  let formTitle = "New task";
  let saveLabel = "Create task";
  if (task) {
    formTitle = "Edit task";
    saveLabel = "Save";
  } else if (parentTitle) {
    formTitle = "New subtask";
    saveLabel = "Create subtask";
  }
  return (
    <FormSheet
      title={formTitle}
      description={place ?? (parentTitle ? `Subtask of ${parentTitle}` : undefined)}
      saveLabel={saveLabel}
      dirty={dirty}
      pending={pending}
      canSave={title.length > 0 && dateFieldValid(due) && ready}
      error={error}
      onClose={onClose}
      onSave={() => onSubmit({ ...draft, title, dueDate: due || null })}
    >
      <TextField
        label="Title"
        value={draft.title}
        onChange={(value) => set("title", value)}
        maxLength={300}
        autoFocus={!task}
        placeholder="What needs to happen?"
      />
      <SelectField
        label="Status"
        value={draft.status}
        onChange={(value) => set("status", value)}
        choices={taskStatusValues.map((value) => ({ value, label: taskStatusLabels[value] }))}
      />
      <SelectField
        label="Priority"
        value={draft.priority}
        onChange={(value) => set("priority", value)}
        choices={taskPriorityValues.map((value) => ({ value, label: taskPriorityLabels[value] }))}
      />
      <SelectField
        label="Assignee"
        value={draft.assigneeActorEntityId ?? unassigned}
        onChange={(value) => set("assigneeActorEntityId", value === unassigned ? null : value)}
        choices={[
          { value: unassigned, label: "Unassigned" },
          ...assignees.map((actor) => ({
            value: actor.entityId,
            label: actor.name,
            description: actor.type === "agent" ? "Agent" : undefined,
          })),
        ]}
        description="Only people and agents who can read this project appear here."
      />
      {me && draft.assigneeActorEntityId !== me.entityId ? (
        <Button
          variant="outline"
          size="sm"
          className="-mt-2 self-start"
          onPress={() => set("assigneeActorEntityId", me.entityId)}
        >
          <Text>Assign to me</Text>
        </Button>
      ) : null}
      <DateField label="Due date" value={due} onChange={setDue} />
      <TextField
        label="Description"
        value={draft.description}
        onChange={(value) => set("description", value)}
        multiline
        maxLength={20000}
        placeholder="Add details"
      />
      {attachments}
    </FormSheet>
  );
}
