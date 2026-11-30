import {
  taskLinkRelations,
  taskLinkRelationLabels,
  type TaskLinkRelation,
} from "@substrate/contracts/tasks/links";

import { useState } from "react";

import type { Task } from "../types";
import { TaskLinks as TaskLinksView } from "./task-links-view";
import { blockedTaskIds, taskRelations } from "./task-relations";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { FormDialog } from "@/components/feedback/form-dialog";
import { SelectField } from "@/components/forms/select-field";
import { RecordSectionAction } from "@/components/layout/record-section";
import { RecordPicker } from "@/components/records/record-picker";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { useLoadedProject } from "@/queries/tasks/use-project";
import { Plus } from "lucide-react";
import { toast } from "sonner";

export function TaskLinks({ task }: { task: Task }) {
  const { organizationId } = useWorkspaceScope();
  const { resource, capabilities } = useLoadedProject(organizationId, task.projectEntityId);
  const { canEdit } = capabilities;
  const write = useTasksMutation(organizationId);
  const [open, setOpen] = useState(false);
  const [relation, setRelation] = useState<TaskLinkRelation>("blocked_by");
  const [otherTaskEntityId, setOtherTaskEntityId] = useState("");
  const detail = resource.data;
  if (!detail) return null;
  const target = {
    organizationId,
    projectEntityId: detail.project.entityId,
    taskEntityId: task.entityId,
  };
  const linkFailed = (error: Error) =>
    toast.error(actionErrorMessage(error, "Couldn’t change the links. Try again."));
  return (
    <TaskLinksView
      relations={taskRelations(detail.links, task.entityId)}
      blocked={blockedTaskIds(detail.links, detail.tasks).has(task.entityId)}
      pending={write.isPending}
      onRemove={
        canEdit
          ? (linkId) =>
              write.mutate({ ...target, action: "removeTaskLink", linkId }, { onError: linkFailed })
          : undefined
      }
      add={
        canEdit && (
          <>
            <RecordSectionAction
              label="Link a task"
              onClick={() => {
                write.reset();
                setOtherTaskEntityId("");
                setOpen(true);
              }}
            >
              <Plus aria-hidden="true" />
            </RecordSectionAction>
            {open && (
              <FormDialog
                title="Link a task"
                saveLabel="Link task"
                description="Choose a dependency or duplicate. Use Linked records for general context."
                pending={write.isPending}
                disabled={!otherTaskEntityId}
                error={write.error}
                onClose={() => setOpen(false)}
                onSubmit={() =>
                  write.mutate(
                    { ...target, action: "addTaskLink", relation, otherTaskEntityId },
                    {
                      onSuccess: () => setOpen(false),
                    },
                  )
                }
              >
                <SelectField
                  label="How this task relates"
                  disabled={write.isPending}
                  value={relation}
                  onChange={setRelation}
                  options={taskLinkRelations
                    .filter((value) => value !== "related_to")
                    .map((value) => ({
                      value,
                      label: taskLinkRelationLabels[value],
                    }))}
                />
                <RecordPicker
                  label="Task"
                  kinds={["task"]}
                  value={otherTaskEntityId}
                  excludeIds={[task.entityId]}
                  disabled={write.isPending}
                  onChange={setOtherTaskEntityId}
                />
              </FormDialog>
            )}
          </>
        )
      }
    />
  );
}
