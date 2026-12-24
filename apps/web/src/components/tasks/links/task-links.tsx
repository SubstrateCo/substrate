import { taskCapabilities } from "@substrate/contracts/access/capabilities";
import {
  taskLinkRelationLabels,
  taskLinkRelations,
  type TaskLinkRelation,
} from "@substrate/contracts/tasks/links";

import { useState } from "react";

import { TaskBlockedCue } from "../list/task-list-item";
import type { ProjectDetail, Task } from "../types";
import { blockedTaskIds, taskRelations, type TaskRelation } from "./task-relations";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SelectField } from "@/components/forms/select-field";
import { RowAction } from "@/components/layout/actions/row-actions";
import { recordRows } from "@/components/layout/record-section";
import { PanelSection } from "@/components/records/panel/panel-section";
import { RecordPicker } from "@/components/records/record-picker";
import { RelatedRecordRow } from "@/components/records/related/related-record-row";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { isArchivedTask } from "@/lib/tasks/task-status";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { Link2, Unlink } from "lucide-react";

const directRelations = taskLinkRelations.filter((value) => value !== "related_to");

export function TaskLinks({
  showStatus,
  task,
  detail,
}: {
  showStatus: boolean;
  task: Task;
  detail: Pick<ProjectDetail, "level" | "project" | "tasks" | "links">;
}) {
  const { organizationId } = useWorkspaceScope();
  const { canEdit } = taskCapabilities({
    level: detail.level,
    archived: isArchivedTask(task),
    projectArchived: !!detail.project.archivedAt,
  });
  const add = useTasksMutation(organizationId);
  const unlink = useTasksMutation(organizationId, {
    errorMessage: "Couldn’t change the links. Try again.",
  });
  const [open, setOpen] = useState(false);
  const [relation, setRelation] = useState<TaskLinkRelation>("blocked_by");
  const [otherTaskEntityId, setOtherTaskEntityId] = useState("");
  const [removing, setRemoving] = useState<TaskRelation | null>(null);
  const target = {
    organizationId,
    projectEntityId: detail.project.entityId,
    taskEntityId: task.entityId,
  };
  const pending = add.isPending || unlink.isPending;
  const visible = taskRelations(detail.links, task.entityId).filter(
    (row) => row.other && row.relation !== "related_to",
  );
  return (
    <PanelSection
      id="taskLinks"
      empty={!visible.length}
      create={
        canEdit && {
          label: "Link a task",
          icon: Link2,
          onClick: () => {
            add.reset();
            setOtherTaskEntityId("");
            setOpen(true);
          },
        }
      }
      aria-label="Linked tasks"
      title="Linked tasks"
      count={visible.length || undefined}
      cue={
        showStatus &&
        blockedTaskIds(detail.links, detail.tasks).has(task.entityId) && <TaskBlockedCue />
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
              error={add.error}
              onClose={() => setOpen(false)}
              onSubmit={() => {
                if (!otherTaskEntityId) return;
                add.mutate(
                  { ...target, action: "addTaskLink", relation, otherTaskEntityId },
                  { onSuccess: () => setOpen(false) },
                );
              }}
            >
              <SelectField
                label="How this task relates"
                disabled={pending}
                value={relation}
                onChange={setRelation}
                options={directRelations.map((value) => ({
                  value,
                  label: taskLinkRelationLabels[value],
                }))}
              />
              <RecordPicker
                label="Task"
                kinds={["task"]}
                value={otherTaskEntityId}
                excludeIds={[task.entityId]}
                disabled={pending}
                onChange={setOtherTaskEntityId}
              />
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
                unlink.mutate({ ...target, action: "removeTaskLink", linkId: removing.id });
                setRemoving(null);
              }}
            />
          )}
        </>
      }
    >
      {!visible.length && <ContentNotice variant="inline" title="No linked tasks" />}
      {directRelations.map((kind) => {
        const rows = visible.filter((row) => row.relation === kind);
        if (!rows.length) return null;
        const label = taskLinkRelationLabels[kind];
        return (
          <div key={kind} role="group" aria-label={label}>
            <ul className={recordRows}>
              {rows.map((row) =>
                row.other ? (
                  <RelatedRecordRow
                    key={row.id}
                    target={{
                      entityId: row.other.entityId,
                      entityType: "task",
                      location: row.other.projectEntityId,
                    }}
                    title={row.other.title}
                    caption={label}
                    actions={
                      canEdit ? (
                        <RowAction
                          label={`Unlink ${row.other.title}`}
                          destructive
                          disabled={pending}
                          onClick={() => setRemoving(row)}
                        >
                          <Unlink aria-hidden="true" />
                        </RowAction>
                      ) : undefined
                    }
                  />
                ) : null,
              )}
            </ul>
          </div>
        );
      })}
    </PanelSection>
  );
}
