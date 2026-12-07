import {
  mcpOAuthCallbackPort,
  mcpOAuthRedirectUri,
  type McpConnection,
  type McpConnectionView,
  type McpSecretValues,
} from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { useId, type ReactNode } from "react";

import { mcpErrorMessage } from "./connection-labels";
import { RedirectUri, RemoveRow, RowGroup, TextField } from "./form-fields";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldError, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  connectionFromDraft,
  draftFromConnection,
  keepsSavedClientSecret,
  keepsSavedSecret,
  newArgRow,
  newValueRow,
  withRowKey,
  type McpConnectionDraft,
  type McpValueRow,
} from "@/lib/agents/mcp/connection-draft";

const transports = [
  { value: "stdio", label: "Local command" },
  { value: "http", label: "Remote (HTTP)" },
  { value: "sse", label: "Remote (SSE, legacy)" },
] as const;

const authOptions = [
  { value: "none", label: "None" },
  { value: "oauth", label: "OAuth" },
] as const;

const replaceAt = <T,>(items: readonly T[], index: number, value: T) =>
  items.map((item, at) => (at === index ? value : item));

function valuePlaceholder(row: McpValueRow, keepsSaved: boolean, plain: string) {
  if (keepsSaved) return "Saved. Leave blank to keep.";
  return row.secret ? "Secret value" : plain;
}

/** Environment variables or request headers. Secret rows go to the desktop's vault. */
function ValueRows({
  id,
  noun,
  title,
  description,
  addLabel,
  namePlaceholder,
  valuePlaceholder: plainPlaceholder,
  rows,
  keepsSaved,
  errors,
  onChange,
}: {
  id: string;
  noun: string;
  title: string;
  description: ReactNode;
  addLabel: string;
  namePlaceholder: string;
  valuePlaceholder: string;
  rows: McpValueRow[];
  /** True when a blank value keeps the row's stored secret. */
  keepsSaved: (row: McpValueRow) => boolean;
  errors?: Record<number, string>;
  onChange: (rows: McpValueRow[]) => void;
}) {
  return (
    <RowGroup
      id={id}
      title={title}
      description={description}
      addLabel={addLabel}
      onAdd={() => onChange([...rows, newValueRow()])}
    >
      {rows.map((row, index) => {
        const error = errors?.[index];
        const rowId = `${id}-${row.id}`;
        const describedBy = error ? `${rowId}-error` : undefined;
        const set = (next: McpValueRow) => onChange(replaceAt(rows, index, next));
        const label = `${noun} ${index + 1}`;
        return (
          <li key={row.id} className="grid gap-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Input
                aria-label={`${label} name`}
                aria-invalid={!!error}
                aria-describedby={describedBy}
                autoComplete="off"
                spellCheck={false}
                placeholder={namePlaceholder}
                maxLength={200}
                className="min-w-0 flex-1 basis-32"
                value={row.key}
                onChange={(event) => set(withRowKey(row, event.target.value))}
              />
              <Input
                aria-label={`${label} value`}
                aria-invalid={!!error}
                aria-describedby={describedBy}
                type={row.secret ? "password" : "text"}
                autoComplete={row.secret ? "new-password" : "off"}
                spellCheck={false}
                placeholder={valuePlaceholder(row, keepsSaved(row), plainPlaceholder)}
                maxLength={row.secret ? 20000 : 10000}
                className="min-w-0 flex-2 basis-40"
                value={row.value}
                onChange={(event) => set({ ...row, value: event.target.value })}
              />
              <div className="flex shrink-0 items-center gap-1">
                <div className="flex items-center gap-2 px-1">
                  <Checkbox
                    id={`${rowId}-secret`}
                    checked={row.secret}
                    onCheckedChange={(checked) => set({ ...row, secret: checked === true })}
                  />
                  <Label htmlFor={`${rowId}-secret`} variant="caption">
                    Secret<span className="sr-only"> {label.toLowerCase()}</span>
                  </Label>
                </div>
                <RemoveRow
                  label={`Remove ${label.toLowerCase()}`}
                  onClick={() => onChange(rows.filter((_, at) => at !== index))}
                />
              </div>
            </div>
            <FieldError id={describedBy}>{error}</FieldError>
          </li>
        );
      })}
    </RowGroup>
  );
}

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
  const port = Number(draft.callbackPort.trim());
  const portValid = Number.isInteger(port) && port >= 1024 && port <= 65535;
  const hasClient = !!draft.clientId.trim();
  let secretPlaceholder = "Optional";
  if (keepsSavedClientSecret(draft)) secretPlaceholder = "Saved. Leave blank to keep.";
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
        <>
          <TextField
            id={`${id}-command`}
            label="Command"
            description="The program that starts the server, such as npx or uvx. Substrate runs it without a shell."
            placeholder="npx"
            required
            maxLength={2000}
            value={draft.command}
            error={errors?.command}
            onChange={(command) => update({ command })}
          />
          <RowGroup
            id={`${id}-args`}
            title="Arguments"
            description="One argument per row, in order."
            addLabel="Add argument"
            onAdd={() => update({ args: [...draft.args, newArgRow()] })}
          >
            {draft.args.map((arg, index) => {
              const argError = errors?.args[index];
              const errorId = `${id}-arg-${arg.id}-error`;
              return (
                <li key={arg.id} className="grid gap-1">
                  <div className="flex min-w-0 gap-2">
                    <Input
                      aria-label={`Argument ${index + 1}`}
                      aria-invalid={!!argError}
                      aria-describedby={argError ? errorId : undefined}
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={10000}
                      className="min-w-0 flex-1"
                      placeholder={index === 0 ? "-y" : undefined}
                      value={arg.value}
                      onChange={(event) =>
                        update({
                          args: draft.args.map((item) =>
                            item.id === arg.id ? { ...item, value: event.target.value } : item,
                          ),
                        })
                      }
                    />
                    <RemoveRow
                      label={`Remove argument ${index + 1}`}
                      onClick={() =>
                        update({ args: draft.args.filter((item) => item.id !== arg.id) })
                      }
                    />
                  </div>
                  <FieldError id={errorId}>{argError}</FieldError>
                </li>
              );
            })}
          </RowGroup>
          <ValueRows
            id={`${id}-env`}
            noun="Variable"
            title="Environment variables"
            description="Settings the server reads when it starts. Turn on Secret for keys and tokens. Substrate keeps secrets in this desktop's vault."
            addLabel="Add variable"
            namePlaceholder="NAME"
            valuePlaceholder="value"
            rows={draft.environment}
            keepsSaved={(row) => keepsSavedSecret(draft, row)}
            errors={errors?.environment}
            onChange={(environment) => update({ environment })}
          />
        </>
      ) : (
        <>
          <TextField
            id={`${id}-url`}
            label="URL"
            placeholder="https://mcp.example.com/mcp"
            type="url"
            required
            maxLength={4000}
            value={draft.url}
            error={errors?.url}
            onChange={(url) => update({ url })}
          />
          <ValueRows
            id={`${id}-headers`}
            noun="Header"
            title="Headers"
            description="Sent with each request. Turn on Secret for values like an Authorization header. Substrate keeps secrets in this desktop's vault."
            addLabel="Add header"
            namePlaceholder="Authorization"
            valuePlaceholder="value"
            rows={draft.headers}
            keepsSaved={(row) => keepsSavedSecret(draft, row)}
            errors={errors?.headers}
            onChange={(headers) => update({ headers })}
          />
          <FieldSet className="min-w-0">
            <FieldLegend variant="label">Authentication</FieldLegend>
            <div className="w-fit">
              <SegmentedControl
                aria-label="Authentication"
                value={draft.auth}
                options={authOptions}
                onValueChange={(auth) => update({ auth })}
              />
            </div>
          </FieldSet>
          {draft.auth === "oauth" && (
            <div className="min-w-0 rounded-lg border p-4">
              <FieldSet className="min-w-0">
                <FieldLegend variant="label">OAuth settings</FieldLegend>
                <p className="text-sm text-muted-foreground">
                  Most servers need none of these. Substrate registers itself when you sign in. Fill
                  these in only if the provider asks for your own OAuth app.
                </p>
                <TextField
                  id={`${id}-client-id`}
                  label="Client ID"
                  placeholder="Optional"
                  maxLength={500}
                  value={draft.clientId}
                  error={errors?.clientId}
                  onChange={(clientId) => update({ clientId })}
                />
                {hasClient && (
                  <TextField
                    id={`${id}-client-secret`}
                    label="Client secret"
                    type="password"
                    placeholder={secretPlaceholder}
                    maxLength={20000}
                    value={draft.clientSecret}
                    error={errors?.clientSecret}
                    onChange={(clientSecret) => update({ clientSecret })}
                  />
                )}
                <TextField
                  id={`${id}-scopes`}
                  label="Scopes"
                  description="Separate scopes with spaces. Leave blank to use the server's default."
                  placeholder="Optional"
                  maxLength={5000}
                  value={draft.scopes}
                  error={errors?.scopes}
                  onChange={(scopes) => update({ scopes })}
                />
                <TextField
                  id={`${id}-port`}
                  label="Callback port"
                  description="Use a fixed port when the provider must match the redirect URI exactly."
                  placeholder={hasClient ? String(mcpOAuthCallbackPort) : "Any free port"}
                  inputMode="numeric"
                  maxLength={5}
                  value={draft.callbackPort}
                  error={errors?.callbackPort}
                  onChange={(callbackPort) => update({ callbackPort })}
                />
                {hasClient && (
                  <RedirectUri
                    id={`${id}-redirect`}
                    uri={mcpOAuthRedirectUri(portValid ? port : undefined)}
                    description="Add this redirect URI to your OAuth app."
                  />
                )}
              </FieldSet>
            </div>
          )}
        </>
      )}
    </FormDialog>
  );
}
