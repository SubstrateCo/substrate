import { taskFormSchema } from "@substrate/contracts/tasks/forms";
import { taskLabelIds } from "@substrate/contracts/tasks/labels";
import { assignableActors } from "@substrate/contracts/tasks/project-access";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useRouter } from "@tanstack/react-router";

import { useId, useRef, useState, type KeyboardEvent } from "react";

import { PendingButton } from "../../feedback/actions/pending-button";
import { TaskLabelPicker } from "../labels/task-label-picker";
import { taskPriorityOptions, taskStatusOptions } from "../task-cues/task-options";
import type { ProjectDetail, Task, TaskDraft } from "../types";
import { TaskDiscussionPicker } from "./task-discussion-picker";
import { changedTaskFields } from "./task-patch";
import { AttachFilesButton, AttachmentDraftList } from "@/components/attachments/attachment-picker";
import { FileDropZone } from "@/components/attachments/file-drop-zone";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { DateField } from "@/components/forms/date-field";
import { FormTextField } from "@/components/forms/form-text-field";
import { SelectField } from "@/components/forms/select-field";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { ActorSelect } from "@/components/people/actor-select";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { actorIdentity } from "@/lib/actors/identity";
import { changeField } from "@/lib/forms/change-field";
import { hiddenTaskInline } from "@/lib/tasks/task-status";
import { useAttachmentUploads } from "@/queries/files/use-attachment-uploads";
import { useTasksMutation } from "@/queries/tasks/mutations";

/** A task item with the description from its own read. */
type DescribedTask = Task & Pick<TaskDraft, "description">;

function useTaskForm({
  task,
  initialStatus,
  assignees,
  pending,
  onSubmit,
  onDirtyChange,
}: {
  task?: DescribedTask;
  initialStatus?: Task["status"];
  assignees: ProjectDetail["actors"];
  pending: boolean;
  onSubmit: (draft: TaskDraft) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  return useForm({
    defaultValues: {
      title: task?.title ?? "",
      description: task?.description ?? "",
      status: task?.status ?? initialStatus ?? "not_started",
      priority: task?.priority ?? "none",
      assignee: task?.assigneeActorEntityId ?? "unassigned",
      dueDate: task?.dueDate ?? "",
      labelIds: task?.labelIds ?? [],
    },
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: taskFormSchema(assignees.map((actor) => actor.entityId)).extend({
        labelIds: taskLabelIds,
      }),
    },
    listeners: {
      onChange: ({ formApi }) => {
        if (!task || !onDirtyChange) return;
        const { title, description } = formApi.state.values;
        onDirtyChange(title !== task.title || description !== task.description);
      },
    },
    onSubmit: ({ value }) => {
      if (pending) return;
      onSubmit({
        title: value.title,
        description: value.description,
        status: value.status,
        priority: value.priority,
        assigneeActorEntityId: value.assignee === "unassigned" ? null : value.assignee,
        dueDate: value.dueDate || null,
        labelIds: value.labelIds,
      });
    },
  });
}

type TaskEditorForm = ReturnType<typeof useTaskForm>;

const errorDescription =
  "Couldn’t save this task. Check its fields and make sure the assignee still has project access.";

function isSaveShortcut(event: KeyboardEvent<HTMLElement>) {
  return event.key === "Enter" && (event.ctrlKey || event.metaKey);
}

/** Saves through the tasks mutation, and reports the save only if the person stayed on the page. */
function useTaskSave(onSaved: (id: string) => void) {
  const { organizationId } = useWorkspaceScope();
  const save = useTasksMutation(organizationId);
  const router = useRouter();
  return {
    organizationId,
    save,
    mutate: (variables: Parameters<typeof save.mutate>[0]) => {
      const destination = router.latestLocation.href;
      save.mutate(variables, {
        onSuccess: ({ id }) => {
          if (router.latestLocation.href === destination) onSaved(id);
        },
      });
    },
  };
}

function TaskTextFields({ form }: { form: TaskEditorForm }) {
  const id = useId();
  return (
    <>
      <form.Field name="title">
        {(field) => (
          <FormTextField
            field={field}
            id={`${id}-title`}
            label="Task title"
            autoFocus
            aria-required
            maxLength={300}
          />
        )}
      </form.Field>
      <form.Field name="description">
        {(field) => (
          <FormTextField
            field={field}
            id={`${id}-description`}
            label="Task description"
            description="Supports Markdown."
            multiline
            maxLength={20000}
          />
        )}
      </form.Field>
    </>
  );
}

export function TaskCreateForm({
  detail,
  parentTaskEntityId,
  initialStatus,
  onSaved,
  onCancel,
  onRestoreFocus,
}: {
  detail: ProjectDetail;
  parentTaskEntityId?: string;
  initialStatus?: Task["status"];
  onSaved: (id: string) => void;
  onCancel: () => void;
  onRestoreFocus: () => void;
}) {
  const { organizationId, save, mutate } = useTaskSave(onSaved);
  const uploads = useAttachmentUploads();
  const requestId = useRef(crypto.randomUUID());
  const [discussionSource, setDiscussionSource] =
    useState<Parameters<typeof TaskDiscussionPicker>[0]["value"]>(null);
  const pending = save.isPending;
  const attachmentsReady = !uploads.items.length || uploads.ready;
  const assignees = assignableActors(detail);
  const form = useTaskForm({
    assignees,
    pending: pending || !attachmentsReady,
    initialStatus,
    onSubmit: (draft) =>
      mutate({
        action: "createTask",
        organizationId,
        projectEntityId: detail.project.entityId,
        ...draft,
        parentTaskEntityId,
        attachmentFileIds: uploads.fileIds,
        requestId: requestId.current,
        sourceMessageId: discussionSource?.id,
        useSourceThreadAsDiscussion: !!discussionSource,
      }),
  });
  const submit = () => {
    if (!pending && attachmentsReady) void form.handleSubmit();
  };
  const parentTitle = detail.tasks.find((task) => task.entityId === parentTaskEntityId)?.title;
  const creationPlace = parentTaskEntityId
    ? `In ${detail.project.name}, under ${parentTitle ?? hiddenTaskInline}`
    : `In ${detail.project.name}`;
  return (
    <FormDialog
      onKeyDown={(event) => {
        if (!isSaveShortcut(event)) return;
        event.preventDefault();
        submit();
      }}
      pending={pending}
      disabled={!attachmentsReady}
      error={save.error}
      errorDescription={errorDescription}
      onSubmit={submit}
      title={parentTaskEntityId ? "New subtask" : "New task"}
      description={<span title={creationPlace}>{creationPlace}</span>}
      saveLabel={parentTaskEntityId ? "Create subtask" : "Create task"}
      size="lg"
      onClose={onCancel}
      onRestoreFocus={onRestoreFocus}
    >
      <div className="@container min-w-0 space-y-4">
        <TaskTextFields form={form} />
        <TaskDiscussionPicker
          value={discussionSource}
          onChange={setDiscussionSource}
          disabled={pending}
        />
        <TaskScheduleFields form={form} assignees={assignees} actors={detail.actors} />
        {!!detail.project.taskLabels.length && (
          <Field>
            <FieldLabel>Labels</FieldLabel>
            <form.Field name="labelIds">
              {(field) => (
                <TaskLabelPicker
                  labels={detail.project.taskLabels}
                  value={field.state.value}
                  onChange={field.handleChange}
                  disabled={pending}
                />
              )}
            </form.Field>
          </Field>
        )}
        <FileDropZone label="New task attachments" disabled={pending} onFiles={uploads.add}>
          <div className="grid gap-3 rounded-lg border border-dashed p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">Drop files here · Up to 5 MiB each</p>
              <AttachFilesButton disabled={pending} onFiles={uploads.add} />
            </div>
            <AttachmentDraftList uploads={uploads} disabled={pending} />
          </div>
        </FileDropZone>
      </div>
    </FormDialog>
  );
}

/** Edits a task's title and description in place. `onDone` runs after a save or a cancel. */
export function TaskEditForm({
  detail,
  task,
  onDone,
  onDirtyChange,
}: {
  detail: Pick<ProjectDetail, "actors" | "project">;
  task: DescribedTask;
  onDone: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { organizationId, save, mutate } = useTaskSave(onDone);
  const pending = save.isPending;
  const error = save.error;
  const initial = useRef(task);
  const form = useTaskForm({
    task,
    assignees: assignableActors(detail, task.assigneeActorEntityId),
    pending,
    // The form reads its options again after each render, so `task` here is the latest one.
    onSubmit: (draft) => {
      const changes = changedTaskFields(task, {
        ...draft,
        title: draft.title === initial.current.title ? task.title : draft.title,
        description:
          draft.description === initial.current.description ? task.description : draft.description,
        status: task.status,
        priority: task.priority,
        assigneeActorEntityId: task.assigneeActorEntityId,
        dueDate: task.dueDate,
        labelIds: task.labelIds,
      });
      if (!Object.keys(changes).length) {
        onDone();
        return;
      }
      mutate({
        action: "updateTask",
        organizationId,
        projectEntityId: detail.project.entityId,
        ...changes,
        taskEntityId: task.entityId,
      });
    },
    onDirtyChange,
  });
  const submit = () => {
    if (!pending) void form.handleSubmit();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The sheet handles Escape in capture and may still be asking about unsaved edits.
    if (event.defaultPrevented) return;
    if (isSaveShortcut(event)) {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape" && !pending) {
      event.preventDefault();
      onDone();
    }
  };
  return (
    <form
      aria-label="Edit task"
      aria-busy={pending}
      noValidate
      className="@container min-w-0 space-y-4"
      onKeyDown={onKeyDown}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <fieldset disabled={pending} className="min-w-0 space-y-4">
        <TaskTextFields form={form} />
        <FormMessage error={error} errorDescription={errorDescription} />
      </fieldset>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onPointerDown={(event) => event.preventDefault()}
          onClick={onDone}
        >
          Cancel
        </Button>
        <PendingButton type="submit" pending={pending}>
          Save
        </PendingButton>
      </div>
    </form>
  );
}

function assigneeLabel(value: string | null, actors: ProjectDetail["actors"]) {
  if (!value) return "Unassigned";
  return actors.find((actor) => actor.entityId === value)?.name ?? "Former member";
}

function TaskScheduleFields({
  form,
  assignees,
  actors,
}: {
  form: TaskEditorForm;
  assignees: ProjectDetail["actors"];
  actors: ProjectDetail["actors"];
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-4 @sm:grid-cols-2">
      <form.Field name="status">
        {(field) => (
          <SelectField
            label="Status"
            value={field.state.value}
            onChange={(value) => changeField(field, value)}
            onBlur={field.handleBlur}
            errors={field.state.meta.errors}
            options={taskStatusOptions}
          />
        )}
      </form.Field>
      <form.Field name="priority">
        {(field) => (
          <SelectField
            label="Priority"
            value={field.state.value}
            onChange={(value) => changeField(field, value)}
            onBlur={field.handleBlur}
            errors={field.state.meta.errors}
            options={taskPriorityOptions}
          />
        )}
      </form.Field>
      <form.Field name="assignee">
        {(field) => {
          const value = field.state.value === "unassigned" ? null : field.state.value;
          const actor = actors.find((candidate) => candidate.entityId === value);
          const invalid = field.state.meta.errors.length > 0;
          return (
            <Field className="min-w-0" data-invalid={invalid}>
              <FieldLabel htmlFor={`${id}-assignee`}>Assignee</FieldLabel>
              <ActorSelect
                value={value}
                actors={assignees}
                onChange={(next) => {
                  field.handleChange(next ?? "unassigned");
                  void field.validate("blur");
                }}
                trigger={
                  <Button
                    id={`${id}-assignee`}
                    type="button"
                    role="combobox"
                    variant="field"
                    className="min-w-0"
                    onBlur={field.handleBlur}
                    aria-invalid={invalid}
                    aria-describedby={invalid ? `${id}-assignee-error` : undefined}
                  />
                }
              >
                <ActorAvatar actor={actor && actorIdentity(actor)} size="xs" />
                <span className="min-w-0 flex-1 truncate text-left">
                  {value && !actor
                    ? "Former member. Choose someone else."
                    : assigneeLabel(value, actors)}
                </span>
              </ActorSelect>
              <FieldError id={`${id}-assignee-error`} errors={field.state.meta.errors} />
            </Field>
          );
        }}
      </form.Field>
      <form.Field name="dueDate">
        {(field) => (
          <DateField
            label="Due date"
            value={field.state.value}
            onChange={field.handleChange}
            onBlur={field.handleBlur}
            errors={field.state.meta.errors}
          />
        )}
      </form.Field>
    </div>
  );
}
