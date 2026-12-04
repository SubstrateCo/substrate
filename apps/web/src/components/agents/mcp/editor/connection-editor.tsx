import type {
  McpConnection,
  McpConnectionView,
  McpSecretValues,
} from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { useId } from "react";

import { mcpErrorMessage } from "../connection-labels";
import { RemoteFields, StdioFields } from "./connection-editor-fields";
import { TextField } from "./form-fields";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import {
  connectionFromDraft,
  draftFromConnection,
  type McpConnectionDraft,
} from "@/lib/agents/mcp/connection-draft";

const transports = [
  { value: "stdio", label: "Local command" },
  { value: "http", label: "Remote (HTTP)" },
  { value: "sse", label: "Remote (SSE, legacy)" },
] as const;

/** Adds a custom server, or edits any saved connection. */
export function McpConnectionEditor({
  view,
  existingIds,
  pending,
  error,
  onClose,
  onSave,
  onRestoreFocus,
}: {
  view?: McpConnectionView;
  existingIds: readonly string[];
  pending: boolean;
  error?: Error | null;
  onClose: () => void;
  onSave: (input: { connection: McpConnection; secrets: McpSecretValues }) => void;
  onRestoreFocus?: () => void;
}) {
  const id = useId();
  const options = { id: view?.connection.id, existingIds };
  const form = useForm({
    // The draft is one value: its field components send partial changes across fields.
    defaultValues: { draft: draftFromConnection(view) },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: ({ value }) => connectionFromDraft(value.draft, options).errors,
    },
    onSubmit: ({ value }) => {
      const result = connectionFromDraft(value.draft, options);
      if (result.connection) onSave(result);
    },
  });
  const draft = useSelector(form.store, (state) => state.values.draft);
  const errors = useSelector(form.store, (state) => state.errorMap.onDynamic);
  const update = (change: Partial<McpConnectionDraft>) =>
    form.setFieldValue("draft", (current) => ({ ...current, ...change }));
  const name = view?.connection.name;
  return (
    <FormDialog
      title={name ? `Edit ${name}` : "Add a custom server"}
      saveLabel={view ? "Save" : "Add"}
      size="lg"
      description="Any MCP server that runs on this desktop or on the web. Substrate keeps it on this desktop. Secrets stay in this desktop's vault and never leave it."
      pending={pending}
      error={error ? mcpErrorMessage(error, "We couldn't save this connection. Try again.") : null}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => void form.handleSubmit()}
    >
      <TextField
        id={`${id}-name`}
        label="Name"
        description={view ? undefined : "Shown in the list. Its ID comes from the name."}
        placeholder="For example: Linear"
        required
        maxLength={200}
        value={draft.name}
        error={errors?.name}
        onChange={(value) => update({ name: value })}
      />
      <FieldSet className="min-w-0">
        <FieldLegend variant="label">Connection type</FieldLegend>
        <div className="max-w-full overflow-x-auto">
          <SegmentedControl
            aria-label="Connection type"
            value={draft.transport}
            options={transports}
            onValueChange={(transport) => update({ transport })}
          />
        </div>
      </FieldSet>
      {draft.transport === "stdio" ? (
        <StdioFields id={id} draft={draft} errors={errors} update={update} />
      ) : (
        <RemoteFields id={id} draft={draft} errors={errors} update={update} />
      )}
    </FormDialog>
  );
}
