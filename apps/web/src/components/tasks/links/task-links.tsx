import { taskLinkFormSchema } from "@substrate/contracts/tasks/forms";
import {
  taskLinkRelations,
  taskLinkRelationLabels,
  type TaskLinkRelation,
} from "@substrate/contracts/tasks/links";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { useState } from "react";

import type { Task } from "../types";
import { TaskLinks as TaskLinksView } from "./task-links-view";
import { blockedTaskIds, taskRelations } from "./task-relations";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SelectField } from "@/components/forms/select-field";
import { RecordSectionAction } from "@/components/layout/record-section";
import { RecordPicker } from "@/components/records/record-picker";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { isArchivedTask } from "@/lib/tasks/task-status";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { useLoadedProject } from "@/queries/tasks/use-project";
import { Plus } from "lucide-react";
import { toast } from "sonner";

const initialRelation: TaskLinkRelation = "blocked_by";

export function TaskLinks({ task }: { task: Task }) {
  const { organizationId } = useWorkspaceScope();
  const { resource, capabilities } = useLoadedProject(organizationId, task.projectEntityId);
  // An archived task takes no new links and keeps the ones it has until it is restored.
  const canEdit = capabilities.canEdit && !isArchivedTask(task);
  const write = useTasksMutation(organizationId);
  const [open, setOpen] = useState(false);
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
                form.setFieldValue("otherTaskEntityId", "");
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
                onSubmit={() => form.handleSubmit()}
              >
                <form.Field name="relation">
                  {(field) => (
                    <SelectField
                      label="How this task relates"
                      disabled={write.isPending}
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
                      disabled={write.isPending}
                      onChange={(id) => field.handleChange(id)}
                    />
                  )}
                </form.Field>
              </FormDialog>
            )}
          </>
        )
      }
    />
  );
}
