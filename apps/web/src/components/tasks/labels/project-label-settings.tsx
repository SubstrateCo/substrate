import { newProjectLabel, type ProjectLabel } from "@substrate/contracts/tasks/labels";

import { useId, useState } from "react";

import type { Project } from "../types";
import { TaskLabel } from "./task-labels";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { GroupTitle, SettingsCard } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { Pencil, Plus, Trash2 } from "lucide-react";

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
  return (
    <>
      <SettingsCard label="Project labels">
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
        {project.taskLabels.length ? (
          <div className="grid gap-2">
            {project.taskLabels.map((label) => (
              <Item key={label.id} size="xs" className="group/row">
                <ItemContent>
                  <span>
                    <TaskLabel label={label} />
                  </span>
                </ItemContent>
                <ItemActions>
                  <RowActions label={`Actions for ${label.name}`}>
                    <RowAction label={`Edit ${label.name}`} onClick={() => setEditing(label)}>
                      <Pencil aria-hidden="true" />
                    </RowAction>
                    <RowAction
                      label={`Delete ${label.name}`}
                      destructive
                      onClick={() => setRemoving(label)}
                    >
                      <Trash2 aria-hidden="true" />
                    </RowAction>
                  </RowActions>
                </ItemActions>
              </Item>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No labels yet. Try “Bug”, “Design”, or “Customer feedback”.
          </p>
        )}
      </SettingsCard>
      {editing && (
        <ProjectLabelForm
          key={editing === "new" ? "new" : editing.id}
          label={editing === "new" ? undefined : editing}
          labels={project.taskLabels}
          pending={save.isPending}
          error={save.error}
          onClose={close}
          onSave={(value) =>
            save.mutate(
              {
                action: "updateProject",
                organizationId,
                projectEntityId: project.entityId,
                name: project.name,
                description: project.description,
                taskLabelChanges:
                  editing === "new" ? { add: [value] } : { update: [{ id: editing.id, ...value }] },
              },
              { onSuccess: close },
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
          pending={save.isPending}
          error={save.error}
          onClose={close}
          onConfirm={() =>
            save.mutate(
              {
                action: "updateProject",
                organizationId,
                projectEntityId: project.entityId,
                name: project.name,
                description: project.description,
                taskLabelChanges: { remove: [removing.id] },
              },
              { onSuccess: close },
            )
          }
        />
      )}
    </>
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
  const [name, setName] = useState(label?.name ?? "");
  const [color, setColor] = useState(label?.color ?? "#6366f1");
  const [validation, setValidation] = useState<{ name?: string; color?: string }>({});
  const previewColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#6366f1";
  return (
    <FormDialog
      title={label ? "Edit label" : "New label"}
      description="Labels belong only to this project."
      saveLabel={label ? "Save" : "Create label"}
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        const parsed = newProjectLabel.safeParse({ name, color });
        if (!parsed.success) {
          setValidation(
            Object.fromEntries(parsed.error.issues.map((issue) => [issue.path[0], issue.message])),
          );
          return;
        }
        if (
          labels.some(
            (item) =>
              item.id !== label?.id && item.name.toLowerCase() === parsed.data.name.toLowerCase(),
          )
        ) {
          setValidation({ name: "A label with this name already exists in this project." });
          return;
        }
        onSave(parsed.data);
      }}
    >
      <div className="grid min-w-0 gap-4">
        <Field data-invalid={!!validation.name}>
          <FieldLabel htmlFor={`${id}-name`}>Label name</FieldLabel>
          <Input
            id={`${id}-name`}
            autoFocus
            value={name}
            maxLength={80}
            placeholder="e.g. Customer feedback"
            aria-invalid={!!validation.name}
            onChange={(event) => {
              setName(event.target.value);
              setValidation({});
            }}
          />
          {validation.name ? (
            <FieldError>{validation.name}</FieldError>
          ) : (
            <FieldDescription>Use a unique name within this project.</FieldDescription>
          )}
        </Field>
        <Field data-invalid={!!validation.color}>
          <FieldLabel htmlFor={`${id}-color`}>Color</FieldLabel>
          <div className="flex items-center gap-2">
            <Input
              type="color"
              aria-label="Pick label color"
              value={previewColor}
              onChange={(event) => {
                setColor(event.target.value);
                setValidation({});
              }}
              className="w-12 shrink-0"
            />
            <Input
              id={`${id}-color`}
              value={color}
              maxLength={7}
              spellCheck={false}
              aria-invalid={!!validation.color}
              onChange={(event) => {
                setColor(event.target.value);
                setValidation({});
              }}
            />
          </div>
          {validation.color ? (
            <FieldError>{validation.color}</FieldError>
          ) : (
            <FieldDescription>Six-digit hex color, such as #6366f1.</FieldDescription>
          )}
        </Field>
      </div>
    </FormDialog>
  );
}
