import {
  mcpOAuthCallbackPort,
  mcpOAuthRedirectUri,
  type McpConnection,
  type McpConnectionView,
  type McpSecretValues,
} from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { useId, type ReactNode } from "react";

import { ServerCredentials, type CredentialChallenge } from "./connection-dialogs";
import { mcpErrorMessage } from "./connection-labels";
import { RedirectUri, SegmentedField, TextField } from "./form-fields";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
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

function Disclosure(props: { label: string; defaultOpen: boolean; children: ReactNode }) {
  return (
    <Collapsible defaultOpen={props.defaultOpen}>
      <CollapsibleTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <ChevronRight className="group-data-[state=open]/button:rotate-90" /> {props.label}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>{props.children}</CollapsibleContent>
    </Collapsible>
  );
}

function valuePlaceholder(draft: McpConnectionDraft, row: McpValueRow | undefined, index: number) {
  if (!row) return index === 0 ? "-y" : undefined;
  if (keepsSavedSecret(draft, row)) return "Saved. Leave blank to keep.";
  return row.secret ? "Secret value" : "value";
}

function ValueRows(props: {
  id: string;
  field: keyof typeof rowGroups;
  draft: McpConnectionDraft;
  errors?: McpConnectionDraftErrors;
  update: (change: Partial<McpConnectionDraft>) => void;
}) {
  const { field, draft, errors, update } = props;
  const { suffix, noun, title, description, create } = rowGroups[field];
  const id = `${props.id}-${suffix}`;
  const rowPrefix = field === "args" ? `${props.id}-arg` : id;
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
            const common = {
              "aria-invalid": !!error,
              "aria-describedby": describedBy,
              spellCheck: false,
            };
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
                        {...common}
                        aria-label={`${label} name`}
                        autoComplete="off"
                        placeholder={field === "environment" ? "NAME" : "Authorization"}
                        maxLength={200}
                        value={named.key}
                        onChange={(e) => set(withRowKey(named, e.target.value))}
                      />
                    </div>
                  )}
                  <div
                    className={
                      named ? "flex w-full min-w-0 flex-2 basis-40" : "flex w-full min-w-0 flex-1"
                    }
                  >
                    <Input
                      {...common}
                      aria-label={named ? `${label} value` : label}
                      type={named?.secret ? "password" : "text"}
                      autoComplete={named?.secret ? "new-password" : "off"}
                      placeholder={valuePlaceholder(draft, named, index)}
                      maxLength={named?.secret ? 20000 : 10000}
                      value={row.value}
                      onChange={(e) => set({ ...row, value: e.target.value })}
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
export function McpConnectionEditor(props: {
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
  const options = { id: props.view?.connection.id, existingIds: props.existingIds };
  const form = useForm({
    defaultValues: { draft: draftFromConnection(props.view) },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: ({ value }) => connectionFromDraft(value.draft, options).errors },
    onSubmit: ({ value }) => {
      const result = connectionFromDraft(value.draft, options);
      if (result.connection) {
        props.onSave({
          ...result,
          discoverAuth:
            value.draft.transport !== "stdio" &&
            value.draft.auth === "auto" &&
            !value.draft.headers.length,
        });
      }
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

  if (props.challenge && props.challenge.connection.transport !== "stdio") {
    const { connection } = props.challenge;
    return (
      <ServerCredentials
        challenge={{ scheme: props.challenge.scheme, connection }}
        pending={props.pending}
        error={props.error}
        onClose={props.onClose}
        onRestoreFocus={props.onRestoreFocus}
        onBack={props.onBack}
        onSubmit={(header, value) =>
          props.onSave({
            connection: { ...connection, secretHeaders: [header] },
            secrets: { [header]: value },
            discoverAuth: true,
          })
        }
      />
    );
  }

  const name = props.view?.connection.name;
  const port = Number(draft.callbackPort.trim());
  const portValid = Number.isInteger(port) && port >= 1024 && port <= 65535;
  const hasClient = !!draft.clientId.trim();
  const addLabel = draft.transport === "stdio" ? "Add" : "Connect";

  return (
    <FormDialog
      title={name ? `Edit ${name}` : "Add a custom server"}
      saveLabel={props.view ? "Save" : addLabel}
      size="lg"
      description="Any MCP server that runs on this desktop or on the web. Substrate keeps it on this desktop. Secrets stay in this desktop's vault and never leave it."
      pending={props.pending}
      error={
        props.error
          ? mcpErrorMessage(props.error, "We couldn't save this connection. Try again.")
          : null
      }
      onClose={props.onClose}
      onRestoreFocus={props.onRestoreFocus}
      onSubmit={() => void form.handleSubmit()}
    >
      <TextField
        {...text("name")}
        label="Name"
        description={props.view ? undefined : "Shown in the list. Its ID comes from the name."}
        placeholder="For example: Linear"
        required
        maxLength={200}
      />
      <SegmentedField
        legend="Connection type"
        value={draft.transport}
        options={transports}
        onValueChange={(transport) => update({ transport })}
      />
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
          <ValueRows field="environment" {...rows} />
        </>
      ) : (
        <>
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
          <Disclosure
            label="Advanced settings"
            defaultOpen={draft.auth !== "auto" || !!draft.headers.length}
          >
            <div className="grid gap-4">
              <ValueRows field="headers" {...rows} />
              <SegmentedField
                legend="Authentication"
                fit
                value={draft.auth}
                options={authOptions}
                onValueChange={(auth) => update({ auth })}
                description={
                  draft.auth === "auto" && !!draft.headers.length
                    ? "Custom headers replace automatic sign-in detection."
                    : undefined
                }
              />
              {draft.auth === "oauth" && (
                <Disclosure
                  label="Custom OAuth app (optional)"
                  defaultOpen={hasClient || !!draft.scopes || !!draft.callbackPort}
                >
                  <FieldSet>
                    <FieldLegend>OAuth settings</FieldLegend>
                    <p className="text-sm text-muted-foreground">
                      Most servers need none of these. Substrate registers itself when you sign in.
                      Fill these in only if the provider asks for your own OAuth app.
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
                        placeholder={
                          keepsSavedClientSecret(draft) ? "Saved. Leave blank to keep." : "Optional"
                        }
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
                </Disclosure>
              )}
            </div>
          </Disclosure>
        </>
      )}
    </FormDialog>
  );
}
