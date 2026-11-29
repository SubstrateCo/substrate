import { mcpOAuthCallbackPort, mcpOAuthRedirectUri } from "@substrate/contracts/harness-runtime";

import { RedirectUri, RemoveRow, RowGroup, TextField } from "./form-fields";
import { ValueRows } from "./value-rows";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { FieldError, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  newArgRow,
  type McpConnectionDraft,
  type McpConnectionDraftErrors,
} from "@/lib/agents/mcp-connection-draft";

type FieldsProps = {
  id: string;
  draft: McpConnectionDraft;
  errors?: McpConnectionDraftErrors;
  update: (change: Partial<McpConnectionDraft>) => void;
};

const authOptions = [
  { value: "none", label: "None" },
  { value: "oauth", label: "OAuth" },
] as const;

export function StdioFields({ id, draft, errors, update }: FieldsProps) {
  return (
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
          const error = errors?.args[index];
          const errorId = `${id}-arg-${arg.id}-error`;
          return (
            <li key={arg.id} className="grid gap-1">
              <div className="flex min-w-0 gap-2">
                <Input
                  aria-label={`Argument ${index + 1}`}
                  aria-invalid={!!error}
                  aria-describedby={error ? errorId : undefined}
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
                  onClick={() => update({ args: draft.args.filter((item) => item.id !== arg.id) })}
                />
              </div>
              <FieldError id={errorId}>{error}</FieldError>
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
        errors={errors?.environment}
        onChange={(environment) => update({ environment })}
      />
    </>
  );
}

export function RemoteFields({ id, draft, errors, update }: FieldsProps) {
  return (
    <>
      <TextField
        id={`${id}-url`}
        label="URL"
        description="The server's MCP endpoint."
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
        <OAuthFields id={id} draft={draft} errors={errors} update={update} />
      )}
    </>
  );
}

function OAuthFields({ id, draft, errors, update }: FieldsProps) {
  const port = Number(draft.callbackPort.trim());
  const portValid = Number.isInteger(port) && port >= 1024 && port <= 65535;
  const hasClient = !!draft.clientId.trim();
  let secretPlaceholder = "Optional";
  if (draft.clientSecretSaved) secretPlaceholder = "Saved. Leave blank to keep.";
  return (
    <div className="min-w-0 rounded-lg border p-4">
      <FieldSet className="min-w-0">
        <FieldLegend variant="label">OAuth settings</FieldLegend>
        <p className="text-sm text-muted-foreground">
          Most servers need none of these. Substrate registers itself when you sign in. Fill these
          in only if the provider asks for your own OAuth app.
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
  );
}
