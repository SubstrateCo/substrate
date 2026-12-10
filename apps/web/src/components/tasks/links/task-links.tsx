import { taskCapabilities } from "@substrate/contracts/access/capabilities";
import { taskLinkFormSchema } from "@substrate/contracts/tasks/forms";
import {
  taskLinkRelations,
  taskLinkRelationLabels,
  type TaskLinkRelation,
} from "@substrate/contracts/tasks/links";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { useState } from "react";

import { TaskBlockedCue } from "../list/task-list-item";
import type { Task } from "../types";
import { blockedTaskIds, taskRelations, type TaskRelation } from "./task-relations";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SelectField } from "@/components/forms/select-field";
import { RowAction } from "@/components/layout/actions/row-actions";
import { RecordSectionAction } from "@/components/layout/record-section";
import { PanelAddAction, PanelSection } from "@/components/records/panel/panel-section";
import { RecordPicker } from "@/components/records/record-picker";
import { RelatedRecords, type RecordRelation } from "@/components/records/related/related-records";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { isArchivedTask } from "@/lib/tasks/task-status";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { useLoadedProject } from "@/queries/tasks/use-project";
import { Link2, Plus, Unlink } from "lucide-react";
import { toast } from "sonner";

const initialRelation: TaskLinkRelation = "blocked_by";

export function TaskLinks({ task }: { task: Task }) {
  const { organizationId } = useWorkspaceScope();
  const { resource } = useLoadedProject(organizationId, task.projectEntityId);
  // An archived task takes no new links and keeps the ones it has until it is restored.
  const { canEdit } = taskCapabilities({
    level: resource.data?.level,
    archived: isArchivedTask(task),
    projectArchived: !!resource.data?.project.archivedAt,
  });
  const write = useTasksMutation(organizationId);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<TaskRelation | null>(null);
  const detail = resource.data;
  const target = detail && {
    organizationId,
    projectEntityId: detail.project.entityId,
    taskEntityId: task.entityId,
  };
  const form = useForm({
    defaultValues: {
      relation: initialRelation,
      otherTaskEntityId: "",
    },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: taskLinkFormSchema },
    onSubmit: ({ value }) => {
      if (!target) return;
      write.mutate(
        { ...target, action: "addTaskLink", ...value },
        {
          onSuccess: () => setOpen(false),
        },
      );
    },
  });
  const otherTaskEntityId = useSelector(form.store, (state) => state.values.otherTaskEntityId);
  if (!detail || !target) return null;
  const pending = write.isPending;
  const visible = taskRelations(detail.links, task.entityId).filter(
    (row) => row.other && row.relation !== "related_to",
  );
  const openPicker = () => {
    write.reset();
    form.setFieldValue("otherTaskEntityId", "");
    setOpen(true);
  };
  return (
    <PanelSection
      id="taskLinks"
      empty={!visible.length}
      add={
        canEdit && (
          <PanelAddAction
            label="Link a task"
            icon={<Link2 aria-hidden="true" />}
            onClick={openPicker}
          />
        )
      }
      aria-label="Linked tasks"
      title="Linked tasks"
      count={visible.length || undefined}
      cue={blockedTaskIds(detail.links, detail.tasks).has(task.entityId) && <TaskBlockedCue />}
      actions={
        canEdit && (
          <RecordSectionAction label="Link a task" onClick={openPicker}>
            <Plus aria-hidden="true" />
          </RecordSectionAction>
        )
      }
      overlay={
        <>
          {canEdit && open && (
            <FormDialog
              title="Link a task"
              saveLabel="Link task"
              description="Choose a dependency or duplicate. Use Linked records for general context."
              pending={pending}
              disabled={!otherTaskEntityId}
              error={write.error}
              onClose={() => setOpen(false)}
              onSubmit={() => form.handleSubmit()}
            >
              <form.Field name="relation">
                {(field) => (
                  <SelectField
                    label="How this task relates"
                    disabled={pending}
                    value={field.state.value}
                    onChange={field.handleChange}
                    onBlur={field.handleBlur}
                    errors={field.state.meta.errors}
                    options={taskLinkRelations
                      .filter((value) => value !== "related_to")
                      .map((value) => ({
                        value,
                        label: taskLinkRelationLabels[value],
                      }))}
                  />
                )}
              </form.Field>
              <form.Field name="otherTaskEntityId">
                {(field) => (
                  <RecordPicker
                    label="Task"
                    kinds={["task"]}
                    value={field.state.value}
                    excludeIds={[task.entityId]}
                    disabled={pending}
                    onChange={(id) => field.handleChange(id)}
                  />
                )}
              </form.Field>
            </FormDialog>
          )}
          {removing && canEdit && (
            <ConfirmDialog
              title={`Unlink ${removing.other?.title ?? "task"}?`}
              description="Remove this task relation. Both tasks and their access stay unchanged."
              destructive
              confirmLabel="Unlink task"
              pending={pending}
              onClose={() => setRemoving(null)}
              onConfirm={() => {
                write.mutate(
                  { ...target, action: "removeTaskLink", linkId: removing.id },
                  {
                    onError: (error) =>
                      toast.error(
                        actionErrorMessage(error, "Couldn’t change the links. Try again."),
                      ),
                  },
                );
                setRemoving(null);
              }}
            />
          )}
        </>
      }
    >
      {!visible.length && <ContentNotice variant="inline" title="No linked tasks" />}
      {taskLinkRelations
        .filter((relation) => relation !== "related_to")
        .map((relation) => {
          const rows = visible.filter((row) => row.relation === relation);
          if (!rows.length) return null;
          const label = taskLinkRelationLabels[relation];
          return (
            <div key={relation} role="group" aria-label={label}>
              <RelatedRecords
                records={rows.flatMap<RecordRelation>(({ other }) =>
                  other
                    ? [
                        {
                          entityId: other.entityId,
                          entityType: "task",
                          title: other.title,
                          archived: false,
                          location: other.projectEntityId,
                          relation: label,
                          direction: "none",
                        },
                      ]
                    : [],
                )}
                renderActions={
                  canEdit
                    ? (record) => (
                        <RowAction
                          label={`Unlink ${record.title}`}
                          destructive
                          disabled={pending}
                          onClick={() =>
                            setRemoving(
                              rows.find((row) => row.other?.entityId === record.entityId) ?? null,
                            )
                          }
                        >
                          <Unlink aria-hidden="true" />
                        </RowAction>
                      )
                    : undefined
                }
              />
            </div>
          );
        })}
    </PanelSection>
  );
}
