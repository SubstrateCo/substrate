import { newWorkspaceLabel, type WorkspaceLabel } from "@substrate/contracts/labels";

import { useId, useState } from "react";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { LabeledField } from "@/components/forms/labeled-field";
import { Input } from "@/components/ui/input";

export function LabelForm({
  label,
  labels,
  pending,
  error,
  onClose,
  onSave,
}: {
  label?: WorkspaceLabel;
  labels: WorkspaceLabel[];
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onSave: (value: Omit<WorkspaceLabel, "id">) => void;
}) {
  const id = useId();
  const [name, setName] = useState(label?.name ?? "");
  const [color, setColor] = useState<string>(label?.color ?? "#6366f1");
  const [touched, setTouched] = useState({ name: false, color: false });
  const schema = newWorkspaceLabel.refine(
    (value) =>
      !labels.some(
        (item) => item.id !== label?.id && item.name.toLowerCase() === value.name.toLowerCase(),
      ),
    { path: ["name"], message: "A label with this name already exists in this workspace." },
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
      description="Workspace members can use this label across tasks and files."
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
          description="Use a unique name within this workspace."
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
