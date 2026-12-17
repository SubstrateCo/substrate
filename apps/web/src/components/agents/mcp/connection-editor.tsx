import {
  mcpOAuthCallbackPort,
  mcpOAuthRedirectUri,
  type McpConnection,
  type McpConnectionView,
  type McpSecretValues,
} from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { useId } from "react";

import { mcpErrorMessage } from "./connection-labels";
import { RedirectUri, TextField } from "./form-fields";
import { ServerCredentials, type CredentialChallenge } from "./server-credentials";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { FieldDescription, FieldError, FieldLegend, FieldSet } from "@/components/ui/field";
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
  type McpArgRow,
  type McpConnectionDraft,
  type McpConnectionDraftErrors,
  type McpValueRow,
} from "@/lib/agents/mcp/connection-draft";
import { ChevronRight, Plus, X } from "lucide-react";

const transports = [
  { value: "stdio", label: "Local command" },
  { value: "http", label: "Remote (HTTP)" },
  { value: "sse", label: "Remote (SSE, legacy)" },
] as const;

const authOptions = [
  { value: "auto", label: "Automatic" },
  { value: "none", label: "None" },
  { value: "oauth", label: "OAuth" },
] as const;

const rowGroups = {
  args: {
    suffix: "args",
    noun: "Argument",
    title: "Arguments",
    create: newArgRow,
    description: "One argument per row, in order.",
  },
  environment: {
    suffix: "env",
    noun: "Variable",
    title: "Environment variables",
    create: newValueRow,
    description:
      "Settings the server reads when it starts. Turn on Secret for keys and tokens. Substrate keeps secrets in this desktop's vault.",
  },
  headers: {
    suffix: "headers",
    noun: "Header",
    title: "Headers",
    create: newValueRow,
    description:
      "Sent with each request. Turn on Secret for values like an Authorization header. Substrate keeps secrets in this desktop's vault.",
  },
};

function valuePlaceholder(draft: McpConnectionDraft, row: McpValueRow | undefined, index: number) {
  if (!row) return index === 0 ? "-y" : undefined;
  if (keepsSavedSecret(draft, row)) return "Saved. Leave blank to keep.";
  return row.secret ? "Secret value" : "value";
}

/** Arguments have only a value. Named rows can store that value in the vault. */
function ValueRows({
  id: formId,
  field,
  draft,
  errors,
  update,
}: {
  id: string;
  field: keyof typeof rowGroups;
  draft: McpConnectionDraft;
  errors?: McpConnectionDraftErrors;
  update: (change: Partial<McpConnectionDraft>) => void;
}) {
  const { suffix, noun, title, description, create } = rowGroups[field];
  const id = `${formId}-${suffix}`;
  const rowPrefix = field === "args" ? `${formId}-arg` : id;
  const rows: (McpArgRow | McpValueRow)[] = draft[field];
  const onChange = (next: typeof rows) => update({ [field]: next });
  return (
    <FieldSet id={id}>
      <FieldLegend>{title}</FieldLegend>
      <FieldDescription>{description}</FieldDescription>
      {rows.length > 0 && (
        <ul className="grid min-w-0 gap-2">
          {rows.map((row, index) => {
            const named = "key" in row ? row : undefined;
            const error = errors?.[field][index];
            const rowId = `${rowPrefix}-${row.id}`;
            const describedBy = error ? `${rowId}-error` : undefined;
            const set = (next: typeof row) => onChange(rows.with(index, next));
            const label = `${noun} ${index + 1}`;
            const remove = (
              <IconAction
                type="button"
                size="icon"
                label={`Remove ${label.toLowerCase()}`}
                onClick={() => onChange(rows.toSpliced(index, 1))}
              >
                <X />
              </IconAction>
            );
            return (
              <li key={row.id} className="grid gap-1">
                <div
                  className={
                    named ? "flex min-w-0 flex-wrap items-center gap-2" : "flex min-w-0 gap-2"
                  }
                >
                  {named && (
                    <div className="flex w-full min-w-0 flex-1 basis-32">
                      <Input
                        aria-label={`${label} name`}
                        aria-invalid={!!error}
                        aria-describedby={describedBy}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={field === "environment" ? "NAME" : "Authorization"}
                        maxLength={200}
                        value={named.key}
                        onChange={(event) => set(withRowKey(named, event.target.value))}
                      />
                    </div>
                  )}
                  <div
                    className={
                      named ? "flex w-full min-w-0 flex-2 basis-40" : "flex w-full min-w-0 flex-1"
                    }
                  >
                    <Input
                      aria-label={named ? `${label} value` : label}
                      aria-invalid={!!error}
                      aria-describedby={describedBy}
                      type={named?.secret ? "password" : "text"}
                      autoComplete={named?.secret ? "new-password" : "off"}
                      spellCheck={false}
                      placeholder={valuePlaceholder(draft, named, index)}
                      maxLength={named?.secret ? 20000 : 10000}
                      value={row.value}
                      onChange={(event) => set({ ...row, value: event.target.value })}
                    />
                  </div>
                  {named ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <div className="flex items-center gap-2 px-1">
                        <Checkbox
                          id={`${rowId}-secret`}
                          checked={named.secret}
                          onCheckedChange={(checked) => set({ ...named, secret: checked === true })}
                        />
                        <Label htmlFor={`${rowId}-secret`} variant="caption">
                          Secret<span className="sr-only"> {label.toLowerCase()}</span>
                        </Label>
                      </div>
                      {remove}
                    </div>
                  ) : (
                    remove
                  )}
                </div>
                <FieldError id={describedBy}>{error}</FieldError>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex w-fit shrink-0">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...rows, create()])}
        >
          <Plus /> Add {noun.toLowerCase()}
        </Button>
      </div>
    </FieldSet>
  );
}

/** Adds a custom server, or edits any saved connection. */
export function McpConnectionEditor({
  view,
  challenge,
  onBack,
  existingIds,
  pending,
  error,
  onClose,
  onSave,
  onRestoreFocus,
}: {
  view?: McpConnectionView;
  challenge?: CredentialChallenge;
  onBack: () => void;
  existingIds: readonly string[];
  pending: boolean;
  error?: Error | null;
  onClose: () => void;
  onSave: (input: {
    connection: McpConnection;
    secrets: McpSecretValues;
    discoverAuth: boolean;
  }) => void;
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
      if (result.connection)
        onSave({
          ...result,
          discoverAuth:
            value.draft.transport !== "stdio" &&
            value.draft.auth === "auto" &&
            !value.draft.headers.length,
        });
    },
  });
  const draft = useSelector(form.store, (state) => state.values.draft);
  const errors = useSelector(form.store, (state) => state.errorMap.onDynamic);
  const update = (change: Partial<McpConnectionDraft>) =>
    form.setFieldValue("draft", (current) => ({ ...current, ...change }));
  const rows = { id, draft, errors, update };
  const text = (
    key: "name" | "command" | "url" | "clientId" | "clientSecret" | "scopes" | "callbackPort",
    suffix: string = key,
  ) => ({
    id: `${id}-${suffix}`,
    value: draft[key],
    error: errors?.[key],
    onChange: (value: string) => update({ [key]: value }),
  });
  const name = view?.connection.name;
  const addLabel = draft.transport === "stdio" ? "Add" : "Connect";
  const port = Number(draft.callbackPort.trim());
  const portValid = Number.isInteger(port) && port >= 1024 && port <= 65535;
  const hasClient = !!draft.clientId.trim();
  let secretPlaceholder = "Optional";
  if (keepsSavedClientSecret(draft)) secretPlaceholder = "Saved. Leave blank to keep.";
  if (challenge && challenge.connection.transport !== "stdio") {
    const connection = challenge.connection;
    return (
      <ServerCredentials
        scheme={challenge.scheme}
        url={connection.url}
        name={connection.name}
        pending={pending}
        error={error}
        onClose={onClose}
        onRestoreFocus={onRestoreFocus}
        onBack={onBack}
        onSubmit={(header, value) =>
          onSave({
            connection: { ...connection, secretHeaders: [header] },
            secrets: { [header]: value },
            discoverAuth: true,
          })
        }
      />
    );
  }
  return (
    <FormDialog
      title={name ? `Edit ${name}` : "Add a custom server"}
      saveLabel={view ? "Save" : addLabel}
      size="lg"
      description="Any MCP server that runs on this desktop or on the web. Substrate keeps it on this desktop. Secrets stay in this desktop's vault and never leave it."
      pending={pending}
      error={error ? mcpErrorMessage(error, "We couldn't save this connection. Try again.") : null}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => void form.handleSubmit()}
    >
      <TextField
        {...text("name")}
        label="Name"
        description={view ? undefined : "Shown in the list. Its ID comes from the name."}
        placeholder="For example: Linear"
        required
        maxLength={200}
      />
      <FieldSet>
        <FieldLegend>Connection type</FieldLegend>
        <div className="max-w-full overflow-x-auto p-1">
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
            {...text("command")}
            label="Command"
            description="The program that starts the server, such as npx or uvx. Substrate runs it without a shell."
            placeholder="npx"
            required
            maxLength={2000}
          />
          <ValueRows field="args" {...rows} />
        </>
      ) : (
        <TextField
          {...text("url")}
          label="URL"
          description={
            draft.auth === "auto" && !draft.headers.length
              ? "Substrate checks whether you need to sign in."
              : undefined
          }
          placeholder="https://mcp.example.com/mcp"
          type="url"
          required
          maxLength={4000}
        />
      )}
      {draft.transport === "stdio" ? (
        <ValueRows field="environment" {...rows} />
      ) : (
        <Collapsible defaultOpen={draft.auth !== "auto" || !!draft.headers.length}>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="outline" size="sm">
              <ChevronRight className="group-data-[state=open]/button:rotate-90" /> Advanced
              settings
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="grid gap-4">
              <ValueRows field="headers" {...rows} />
              <FieldSet>
                <FieldLegend>Authentication</FieldLegend>
                <div className="w-fit">
                  <SegmentedControl
                    aria-label="Authentication"
                    value={draft.auth}
                    options={authOptions}
                    onValueChange={(auth) => update({ auth })}
                  />
                </div>
                {draft.auth === "auto" && !!draft.headers.length && (
                  <FieldDescription>
                    Custom headers replace automatic sign-in detection.
                  </FieldDescription>
                )}
              </FieldSet>
              {draft.auth === "oauth" && (
                <Collapsible defaultOpen={hasClient || !!draft.scopes || !!draft.callbackPort}>
                  <CollapsibleTrigger asChild>
                    <Button type="button" variant="outline" size="sm">
                      <ChevronRight className="group-data-[state=open]/button:rotate-90" /> Custom
                      OAuth app (optional)
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <FieldSet>
                      <FieldLegend>OAuth settings</FieldLegend>
                      <p className="text-sm text-muted-foreground">
                        Most servers need none of these. Substrate registers itself when you sign
                        in. Fill these in only if the provider asks for your own OAuth app.
                      </p>
                      <TextField
                        {...text("clientId", "client-id")}
                        label="Client ID"
                        placeholder="Optional"
                        maxLength={500}
                      />
                      {hasClient && (
                        <TextField
                          {...text("clientSecret", "client-secret")}
                          label="Client secret"
                          type="password"
                          placeholder={secretPlaceholder}
                          maxLength={20000}
                        />
                      )}
                      <TextField
                        {...text("scopes")}
                        label="Scopes"
                        description="Separate scopes with spaces. Leave blank to use the server's default."
                        placeholder="Optional"
                        maxLength={5000}
                      />
                      <TextField
                        {...text("callbackPort", "port")}
                        label="Callback port"
                        description="Use a fixed port when the provider must match the redirect URI exactly."
                        placeholder={hasClient ? String(mcpOAuthCallbackPort) : "Any free port"}
                        inputMode="numeric"
                        maxLength={5}
                      />
                      {hasClient && (
                        <RedirectUri
                          id={`${id}-redirect`}
                          uri={mcpOAuthRedirectUri(portValid ? port : undefined)}
                          description="Add this redirect URI to your OAuth app."
                        />
                      )}
                    </FieldSet>
                  </CollapsibleContent>
                </Collapsible>
              )}
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}
    </FormDialog>
  );
}
