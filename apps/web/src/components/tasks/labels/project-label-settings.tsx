import {
  newProjectLabel,
  type ProjectLabel,
  type TaskLabelChanges,
} from "@substrate/contracts/tasks/labels";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useId, useState } from "react";

import type { Project } from "../types";
import { TaskLabel } from "./task-labels";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { LabeledField } from "@/components/forms/labeled-field";
import { GroupTitle } from "@/components/layout/settings";
import { useAfterClose } from "@/components/messaging/use-after-close";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { changeField } from "@/lib/forms/change-field";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";

export function ProjectLabelSettings({ project }: { project: Project }) {
  const { organizationId } = useWorkspaceScope();
  const save = useTasksMutation(organizationId);
  const [editing, setEditing] = useState<ProjectLabel | "new" | null>(null);
  const [removing, setRemoving] = useState<ProjectLabel | null>(null);
  const close = () => {
    setEditing(null);
    setRemoving(null);
    save.reset();
  };
  const saveChanges = (taskLabelChanges: TaskLabelChanges) =>
    save.mutate(
      {
        action: "updateProject",
        organizationId,
        projectEntityId: project.entityId,
        name: project.name,
        description: project.description,
        taskLabelChanges,
      },
      { onSuccess: close },
    );
  const dialog = { pending: save.isPending, error: save.error, onClose: close };
  return (
    <>
      <section aria-label="Project labels" className="flex min-h-0 flex-col gap-2">
        <div className="shrink-0">
          <GroupTitle
            title="Labels"
            description="A shared vocabulary for this project. Add one or more labels to any task."
            actions={
              <Button
                size="sm"
                variant="outline"
                disabled={project.taskLabels.length >= 100}
                onClick={() => setEditing("new")}
              >
                <Plus aria-hidden="true" />
                New label
              </Button>
            }
          />
        </div>
        {project.taskLabels.length ? (
          <ul
            aria-label="Labels"
            className="flex min-h-0 flex-wrap content-start gap-2 overflow-y-auto overscroll-contain"
          >
            {project.taskLabels.map((label) => (
              <li key={label.id}>
                <ProjectLabelMenu
                  label={label}
                  onEdit={() => setEditing(label)}
                  onDelete={() => setRemoving(label)}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            No labels yet. Try “Bug”, “Design”, or “Customer feedback”.
          </p>
        )}
      </section>
      {editing && (
        <ProjectLabelForm
          key={editing === "new" ? "new" : editing.id}
          label={editing === "new" ? undefined : editing}
          labels={project.taskLabels}
          {...dialog}
          onSave={(value) =>
            saveChanges(
              editing === "new" ? { add: [value] } : { update: [{ id: editing.id, ...value }] },
            )
          }
        />
      )}
      {removing && (
        <ConfirmDialog
          title={`Delete “${removing.name}”?`}
          description="This label will be removed from every task in this project, including archived tasks. The tasks themselves will stay."
          confirmLabel="Delete label"
          destructive
          {...dialog}
          onConfirm={() => saveChanges({ remove: [removing.id] })}
        />
      )}
    </>
  );
}

function ProjectLabelMenu({
  label,
  onEdit,
  onDelete,
}: {
  label: ProjectLabel;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { later, onCloseAutoFocus } = useAfterClose();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="xs" aria-label={`Actions for ${label.name}`}>
          <TaskLabel label={label} />
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={onCloseAutoFocus}>
        <DropdownMenuItem onSelect={() => later(onEdit)}>
          <Pencil aria-hidden="true" />
          Edit label
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => later(onDelete)}>
          <Trash2 aria-hidden="true" />
          Delete label
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ProjectLabelForm({
  label,
  labels,
  pending,
  error,
  onClose,
  onSave,
}: {
  label?: ProjectLabel;
  labels: ProjectLabel[];
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onSave: (value: Omit<ProjectLabel, "id">) => void;
}) {
  const id = useId();
  const schema = newProjectLabel.refine(
    (value) =>
      !labels.some(
        (item) => item.id !== label?.id && item.name.toLowerCase() === value.name.toLowerCase(),
      ),
    { path: ["name"], message: "A label with this name already exists in this project." },
  );
  const form = useForm({
    defaultValues: { name: label?.name ?? "", color: label?.color ?? "#6366f1" },
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => {
      if (!pending) onSave(newProjectLabel.parse(value));
    },
  });
  return (
    <FormDialog
      title={label ? "Edit label" : "New label"}
      description="Labels belong only to this project."
      saveLabel={label ? "Save" : "Create label"}
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        if (!pending) return form.handleSubmit();
      }}
    >
      <div className="grid min-w-0 gap-4">
        <form.Field name="name">
          {(field) => (
            <FormTextField
              field={field}
              id={`${id}-name`}
              label="Label name"
              description="Use a unique name within this project."
              autoFocus
              maxLength={80}
              placeholder="e.g. Customer feedback"
            />
          )}
        </form.Field>
        <form.Field name="color">
          {(field) => {
            const previewColor = /^#[0-9a-fA-F]{6}$/.test(field.state.value)
              ? field.state.value
              : "#6366f1";
            return (
              <LabeledField
                id={`${id}-color`}
                label="Color"
                description="Six-digit hex color, such as #6366f1."
                invalid={!field.state.meta.isValid}
                errors={field.state.meta.errors}
                renderControl={({ id: controlId, invalid, describedBy }) => (
                  <div className="flex items-center gap-2">
                    <div className="flex w-12 min-w-0 shrink-0">
                      <Input
                        type="color"
                        aria-label="Pick label color"
                        value={previewColor}
                        onChange={(event) => changeField(field, event.target.value)}
                      />
                    </div>
                    <Input
                      id={controlId}
                      value={field.state.value}
                      maxLength={7}
                      spellCheck={false}
                      aria-invalid={invalid}
                      aria-describedby={describedBy}
                      onBlur={field.handleBlur}
                      onChange={(event) => changeField(field, event.target.value)}
                    />
                  </div>
                )}
              />
            );
          }}
        </form.Field>
      </div>
    </FormDialog>
  );
}
