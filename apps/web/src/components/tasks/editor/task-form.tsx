import { taskFormSchema } from "@substrate/contracts/tasks/forms";
import { taskLabelIds } from "@substrate/contracts/tasks/labels";
import { assignableActors } from "@substrate/contracts/tasks/project-access";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useRouter } from "@tanstack/react-router";

import { useId, useRef, useState, type KeyboardEvent } from "react";

import { TaskLabelPicker } from "../labels/task-labels";
import { taskPriorityOptions, taskStatusOptions } from "../task-cues/task-options";
import type { ProjectDetail, Task, TaskDraft } from "../types";
import { useTaskFields } from "../use-task-fields";
import { ConfiguredTaskFields } from "./configured-task-fields";
import { TaskDiscussionPicker } from "./task-discussion-picker";
import { changedTaskFields, newTaskFields } from "./task-patch";
import { useConfiguredTaskDraft } from "./use-configured-task-draft";
import { AttachFilesButton, AttachmentDraftList } from "@/components/attachments/attachment-picker";
import { FileDropZone } from "@/components/attachments/file-drop-zone";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { DateField } from "@/components/forms/date-field";
import { FormTextField } from "@/components/forms/form-text-field";
import { LabeledField } from "@/components/forms/labeled-field";
import { SelectField } from "@/components/forms/select-field";
import { usePageSheet } from "@/components/layout/sheet/page-sheet-context";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { ActorSelect } from "@/components/people/actor-select";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { actorIdentity } from "@/lib/actors/identity";
import { changeField } from "@/lib/forms/change-field";
import { hiddenTaskInline } from "@/lib/tasks/task-status";
import { useAttachmentUploads, useUploadLimit } from "@/queries/files/use-attachment-uploads";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { useTaskConfiguration } from "@/queries/tasks/use-task-configuration";

type DescribedTask = Task & Pick<TaskDraft, "description">;

const validationLogic = revalidateLogic({ mode: "blur", modeAfterSubmission: "change" });
const errorDescription =
  "Couldn’t save this task. Check its fields and make sure the assignee still has project access.";
const unavailableDraft = new Error("A field you edited is unavailable. Your draft has been kept.");

function useTaskForm({
  task,
  initialStatus,
  assignees,
  pending,
  onSubmit,
  onDirtyChange,
  onEscape,
}: {
  task?: DescribedTask;
  initialStatus?: Task["status"];
  assignees: ProjectDetail["actors"];
  pending: boolean;
  onSubmit: (draft: TaskDraft) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onEscape?: () => void;
}) {
  const form = useForm({
    defaultValues: {
      title: task?.title ?? "",
      description: task?.description ?? "",
      status: task?.status ?? initialStatus ?? "not_started",
      priority: task?.priority ?? "none",
      assignee: task?.assigneeActorEntityId ?? "unassigned",
      dueDate: task?.dueDate ?? "",
      labelIds: task?.labelIds ?? [],
    },
    validationLogic,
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
    onSubmit: ({ value: { assignee, dueDate, ...fields } }) => {
      if (pending) return;
      onSubmit({
        ...fields,
        assigneeActorEntityId: assignee === "unassigned" ? null : assignee,
        dueDate: dueDate || null,
      });
    },
  });
  const submit = () => {
    if (!pending) void form.handleSubmit();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape" && !pending && onEscape) {
      event.preventDefault();
      onEscape();
    }
  };
  return { form, submit, onKeyDown };
}

type TaskEditorForm = ReturnType<typeof useTaskForm>["form"];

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

function TaskTextFields({ form, description }: { form: TaskEditorForm; description: boolean }) {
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
      {description && (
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
      )}
    </>
  );
}

export function TaskCreateForm({
  detail,
  parentTaskEntityId,
  initialStatus,
  initialStateId,
  initialVariantId,
  onSaved,
  onCancel,
  onRestoreFocus,
}: {
  detail: ProjectDetail;
  parentTaskEntityId?: string;
  initialStatus?: Task["status"];
  initialStateId?: string;
  initialVariantId?: string;
  onSaved: (id: string) => void;
  onCancel: () => void;
  onRestoreFocus: () => void;
}) {
  const id = useId();
  const { organizationId, save, mutate } = useTaskSave(onSaved);
  const [draftError, setDraftError] = useState<Error>();
  const configuration = useTaskConfiguration(organizationId, detail.project.entityId);
  const { display, editable, fields: availability } = useTaskFields(detail.project.entityId);
  const configuredDraft = useConfiguredTaskDraft(
    configuration.data,
    editable,
    initialStateId,
    initialVariantId,
  );
  const uploads = useAttachmentUploads(useUploadLimit(organizationId));
  const requestId = useRef(crypto.randomUUID());
  const [discussionSource, setDiscussionSource] =
    useState<Parameters<typeof TaskDiscussionPicker>[0]["value"]>(null);
  const pending = save.isPending;
  const attachmentsReady = !uploads.items.length || uploads.ready;
  const assignees = assignableActors(detail);
  const { form, submit, onKeyDown } = useTaskForm({
    assignees,
    pending: pending || !attachmentsReady || !configuration.data || !editable("title"),
    initialStatus,
    onSubmit: (draft) => {
      const configured = configuredDraft.write();
      if (!configured) return;
      const fields = newTaskFields(draft, editable, configuredDraft.enabled);
      if (!fields || (parentTaskEntityId && !display.parent)) {
        setDraftError(unavailableDraft);
        return;
      }
      setDraftError(undefined);
      mutate({
        action: "createTask",
        organizationId,
        projectEntityId: detail.project.entityId,
        ...fields,
        ...configured,
        parentTaskEntityId,
        attachmentFileIds: uploads.fileIds,
        requestId: requestId.current,
        sourceMessageId: discussionSource?.id,
        useSourceThreadAsDiscussion: !!discussionSource,
      });
    },
  });
  const parentTitle = detail.tasks.find((task) => task.entityId === parentTaskEntityId)?.title;
  const creationPlace = [
    display.project && `In ${detail.project.name}`,
    display.parent && parentTaskEntityId && `Under ${parentTitle ?? hiddenTaskInline}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const unavailable = availability.status === "error" || availability.status === "unavailable";
  return (
    <FormDialog
      onKeyDown={onKeyDown}
      pending={pending}
      disabled={!attachmentsReady || !configuration.data || !editable("title")}
      error={save.error ?? configuration.error ?? configuredDraft.error ?? draftError}
      errorDescription={draftError?.message ?? configuredDraft.error?.message ?? errorDescription}
      onSubmit={submit}
      title={parentTaskEntityId ? "New subtask" : "New task"}
      description={<span title={creationPlace}>{creationPlace}</span>}
      saveLabel={parentTaskEntityId ? "Create subtask" : "Create task"}
      size="lg"
      onClose={onCancel}
      onRestoreFocus={onRestoreFocus}
    >
      <div className="@container min-w-0 space-y-4">
        {unavailable && <p role="alert">Task fields are unavailable. Your draft has been kept.</p>}
        <TaskTextFields form={form} description={editable("description")} />
        {configuredDraft.enabled && configuration.data && (
          <ConfiguredTaskFields
            configuration={configuration.data}
            draft={configuredDraft}
            disabled={pending}
          />
        )}
        <TaskDiscussionPicker
          value={discussionSource}
          onChange={setDiscussionSource}
          disabled={pending}
        />
        <div className="grid min-w-0 gap-4 @sm:grid-cols-2">
          {display.status && !configuredDraft.enabled && (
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
          )}
          {editable("priority") && (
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
          )}
          {display.assignee && (
            <form.Field name="assignee">
              {(field) => {
                const value = field.state.value === "unassigned" ? null : field.state.value;
                const actor = detail.actors.find((candidate) => candidate.entityId === value);
                return (
                  <div className="min-w-0">
                    <LabeledField
                      id={`${id}-assignee`}
                      label="Assignee"
                      invalid={field.state.meta.errors.length > 0}
                      errors={field.state.meta.errors}
                      renderControl={({ id: controlId, invalid, describedBy }) => (
                        <ActorSelect
                          value={value}
                          actors={assignees}
                          onChange={(next) => {
                            field.handleChange(next ?? "unassigned");
                            void field.validate("blur");
                          }}
                          trigger={
                            <Button
                              id={controlId}
                              type="button"
                              role="combobox"
                              variant="field"
                              onBlur={field.handleBlur}
                              aria-invalid={invalid}
                              aria-describedby={describedBy}
                            />
                          }
                        >
                          <ActorAvatar actor={actor && actorIdentity(actor)} size="xs" />
                          <span className="min-w-0 flex-1 truncate text-left">
                            {value
                              ? (actor?.name ?? "Former member. Choose someone else.")
                              : "Unassigned"}
                          </span>
                        </ActorSelect>
                      )}
                    />
                  </div>
                );
              }}
            </form.Field>
          )}
          {editable("dueDate") && (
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
          )}
        </div>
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
              <p className="text-xs text-muted-foreground">
                Drop files here · Up to {uploads.limitLabel} each
              </p>
              <AttachFilesButton disabled={pending} onFiles={uploads.add} />
            </div>
            <AttachmentDraftList uploads={uploads} disabled={pending} />
          </div>
        </FileDropZone>
      </div>
    </FormDialog>
  );
}

export function TaskEditForm({
  editable,
  detail,
  task,
  onDone,
  onDirtyChange,
}: {
  editable: (id: string) => boolean;
  detail: Pick<ProjectDetail, "actors" | "project">;
  task: DescribedTask;
  onDone: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const sheet = usePageSheet();
  const { organizationId, save, mutate } = useTaskSave(onDone);
  const pending = save.isPending;
  const initial = useRef(task);
  const [draftError, setDraftError] = useState<Error>();
  const { form, submit, onKeyDown } = useTaskForm({
    task,
    assignees: assignableActors(detail, task.assigneeActorEntityId),
    pending,
    onSubmit: (draft) => {
      if (
        !editable("title") ||
        (!editable("description") && draft.description !== initial.current.description)
      ) {
        setDraftError(unavailableDraft);
        return;
      }
      setDraftError(undefined);
      const changes = changedTaskFields(task, {
        ...task,
        title: draft.title === initial.current.title ? task.title : draft.title,
        description:
          !editable("description") || draft.description === initial.current.description
            ? task.description
            : draft.description,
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
    onEscape: sheet ? undefined : onDone,
  });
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
        <TaskTextFields form={form} description={editable("description")} />
        <FormMessage
          error={save.error ?? draftError}
          errorDescription={draftError?.message ?? errorDescription}
        />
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
