import {
  newProjectLabel,
  type ProjectLabel,
  type TaskLabelChanges,
} from "@substrate/contracts/tasks/labels";

import { useId, useState } from "react";

import type { Project } from "../types";
import { TaskLabel } from "./task-labels";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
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
import { useTasksMutation } from "@/queries/tasks/mutations";
import { ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";

export function ProjectLabelSettings({ project }: { project: Project }) {
  const { organizationId } = useWorkspaceScope();
  const save = useTasksMutation(organizationId);
  const [editing, setEditing] = useState<ProjectLabel | "new" | null>(null);
  const [removing, setRemoving] = useState<ProjectLabel | null>(null);
  const { later, onCloseAutoFocus } = useAfterClose();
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
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="xs" aria-label={`Actions for ${label.name}`}>
                      <TaskLabel label={label} />
                      <ChevronDown aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" onCloseAutoFocus={onCloseAutoFocus}>
                    <DropdownMenuItem onSelect={() => later(() => setEditing(label))}>
                      <Pencil aria-hidden="true" />
                      Edit label
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => later(() => setRemoving(label))}
                    >
                      <Trash2 aria-hidden="true" />
                      Delete label
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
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
          onSave={(value) => {
            if (editing === "new") return saveChanges({ add: [value] });
            const changes = {
              ...(value.name !== editing.name && { name: value.name }),
              ...(value.color !== editing.color && { color: value.color }),
            };
            if (!Object.keys(changes).length) return close();
            saveChanges({ update: [{ id: editing.id, ...changes }] });
          }}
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
  const [touched, setTouched] = useState({ name: false, color: false });
  const schema = newProjectLabel.refine(
    (value) =>
      !labels.some(
        (item) => item.id !== label?.id && item.name.toLowerCase() === value.name.toLowerCase(),
      ),
    { path: ["name"], message: "A label with this name already exists in this project." },
  );
  const parsed = schema.safeParse({ name, color });
  const fieldError = (key: "name" | "color") =>
    touched[key] && !parsed.success
      ? parsed.error.issues.find((issue) => issue.path[0] === key)?.message
      : undefined;
  const nameError = fieldError("name");
  const colorError = fieldError("color");
  return (
    <FormDialog
      title={label ? "Edit label" : "New label"}
      description="Labels belong only to this project."
      saveLabel={label ? "Save" : "Create label"}
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        if (pending) return;
        setTouched({ name: true, color: true });
        if (parsed.success) onSave(parsed.data);
      }}
    >
      <div className="grid min-w-0 gap-4">
        <LabeledField
          id={`${id}-name`}
          label="Label name"
          description="Use a unique name within this project."
          invalid={!!nameError}
          errorMessage={nameError}
          renderControl={({ id: controlId, invalid, describedBy }) => (
            <Input
              id={controlId}
              value={name}
              autoFocus
              maxLength={80}
              placeholder="e.g. Customer feedback"
              aria-invalid={invalid}
              aria-describedby={describedBy}
              onBlur={() => setTouched((t) => ({ ...t, name: true }))}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        />
        <LabeledField
          id={`${id}-color`}
          label="Color"
          description="Six-digit hex color, such as #6366f1."
          invalid={!!colorError}
          errorMessage={colorError}
          renderControl={({ id: controlId, invalid, describedBy }) => (
            <div className="flex items-center gap-2">
              <div className="flex w-12 min-w-0 shrink-0">
                <Input
                  type="color"
                  aria-label="Pick label color"
                  value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : "#6366f1"}
                  onChange={(event) => setColor(event.target.value)}
                />
              </div>
              <Input
                id={controlId}
                value={color}
                maxLength={7}
                spellCheck={false}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onBlur={() => setTouched((t) => ({ ...t, color: true }))}
                onChange={(event) => setColor(event.target.value)}
              />
            </div>
          )}
        />
      </div>
    </FormDialog>
  );
}
