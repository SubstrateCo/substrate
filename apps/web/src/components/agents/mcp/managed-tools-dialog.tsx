import type {
  ManagedConnection,
  UpdateManagedConnectionTools,
} from "@substrate/contracts/mcp-connections";

import { useId, useState } from "react";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldLabel } from "@/components/ui/field";

export function ManagedToolsDialog({
  connection,
  tools,
  revision,
  hasAssignedAgents,
  pending,
  error,
  onClose,
  onSave,
}: {
  connection: ManagedConnection;
  tools: string[];
  revision: number;
  hasAssignedAgents: boolean;
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onSave: (input: UpdateManagedConnectionTools) => void;
}) {
  const id = useId();
  const [selected, setSelected] = useState(connection.tools.filter((tool) => tools.includes(tool)));
  const [confirm, setConfirm] = useState(false);
  const added = selected.filter((tool) => !connection.tools.includes(tool));
  const save = (confirmExpansion: boolean) =>
    onSave({ revision, tools: selected, confirmExpansion });

  if (confirm)
    return (
      <ConfirmDialog
        title="Expand access for all attached agents?"
        description={`New tools on ${connection.name}: ${added.join(", ")}.`}
        confirmLabel="Allow tools"
        pending={pending}
        error={
          error ? actionErrorMessage(error, "Couldn't approve read tools. Try again.") : undefined
        }
        onClose={() => setConfirm(false)}
        onConfirm={() => save(true)}
      />
    );

  return (
    <FormDialog
      title={`Read tools on ${connection.name}`}
      description={connection.tier === "workspace" ? "Workspace connection" : "Personal connection"}
      saveLabel={connection.canManage ? "Save" : "Done"}
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        if (!connection.canManage) return onClose();
        if (added.length && hasAssignedAgents) setConfirm(true);
        else save(false);
      }}
    >
      {tools.length === 0 && (
        <p className="text-sm text-muted-foreground">No available read tools.</p>
      )}
      {tools.map((tool, index) => (
        <Field key={tool} orientation="horizontal">
          <Checkbox
            id={`${id}-${index}`}
            checked={selected.includes(tool)}
            disabled={!connection.canManage}
            onCheckedChange={(checked) =>
              setSelected((current) =>
                checked === true ? [...current, tool] : current.filter((name) => name !== tool),
              )
            }
          />
          <FieldContent>
            <FieldLabel htmlFor={`${id}-${index}`}>{tool}</FieldLabel>
          </FieldContent>
        </Field>
      ))}
      {connection.tools.some((tool) => !tools.includes(tool)) && (
        <p className="text-sm text-muted-foreground">
          Previously approved tools that are no longer available will be removed when you save.
        </p>
      )}
    </FormDialog>
  );
}
