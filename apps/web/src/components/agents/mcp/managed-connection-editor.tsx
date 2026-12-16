import {
  createManagedConnection,
  type CreateManagedConnection,
} from "@substrate/contracts/mcp-connections";

import { useId, useState } from "react";

import { ConnectionBadge } from "./connection-badge";
import { ExcelConnectionEditor } from "./excel-connection-editor";
import { TextField } from "./form-fields";
import { ManagedOAuthCallback } from "./managed-oauth-callback";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { OptionSelect } from "@/components/forms/option-select";
import { SettingsNote } from "@/components/layout/settings-section";
import { Field, FieldLabel } from "@/components/ui/field";
import { TextLink } from "@/components/ui/text-link";
import type { ManagedMcpPreset } from "@/lib/agents/mcp/managed-presets";
import { Info } from "lucide-react";

export function ManagedConnectionEditor(props: {
  tier: "workspace" | "personal";
  preset?: ManagedMcpPreset;
  pending: boolean;
  error: Error | null;
  onSave: (input: CreateManagedConnection) => void;
  onClose: () => void;
}) {
  return props.preset?.provider === "excel" ? (
    <ExcelConnectionEditor {...props} />
  ) : (
    <RemoteConnectionEditor {...props} />
  );
}

function RemoteConnectionEditor({
  tier,
  preset,
  pending,
  error,
  onSave,
  onClose,
}: {
  tier: "workspace" | "personal";
  preset?: ManagedMcpPreset;
  pending: boolean;
  error: Error | null;
  onSave: (input: CreateManagedConnection) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(preset?.setup.name ?? "");
  const [endpoint, setEndpoint] = useState(preset?.setup.endpoint ?? "");
  const [auth, setAuth] = useState<CreateManagedConnection["auth"]>(preset?.setup.auth ?? "none");
  const [headerName, setHeaderName] = useState(preset?.setup.headerName ?? "");
  const [secret, setSecret] = useState("");
  const [clientId, setClientId] = useState(preset?.setup.oauth?.clientId ?? "");
  const [authorizationUrl, setAuthorizationUrl] = useState(
    preset?.setup.oauth?.authorizationUrl ?? "",
  );
  const [tokenUrl, setTokenUrl] = useState(preset?.setup.oauth?.tokenUrl ?? "");
  const [scopes, setScopes] = useState(preset?.setup.oauth?.scopes.join(" ") ?? "");
  const [tools, setTools] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const words = (value: string) => [...new Set(value.split(/[\s,]+/).filter(Boolean))];
  const registration = preset?.catalogEntry?.auth.find((method) => method.type === "oauth-client");
  const secretRequired = auth === "oauth" && registration?.clientSecret === "required";
  let custody = "Agents share this credential.";
  if (auth === "none") custody = "No sign-in required.";
  else if (tier === "personal") custody = "Private to you in this workspace.";
  else if (auth === "oauth") custody = "Each member signs in with their own account.";

  return (
    <FormDialog
      title="New remote connection"
      saveLabel="Create connection"
      description={tier === "workspace" ? "Workspace connection" : "Personal connection"}
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        if (secretRequired && !secret) {
          setErrors({ secret: "Enter the registered application's client secret." });
          return;
        }
        const input: CreateManagedConnection = {
          name,
          tier,
          endpoint: endpoint.trim(),
          auth,
          tools: words(tools),
        };
        if (auth === "header") input.headerName = headerName.trim();
        if (auth !== "none" && secret) input.secret = secret;
        if (auth === "oauth")
          input.oauth = {
            clientId: clientId.trim(),
            authorizationUrl: authorizationUrl.trim(),
            tokenUrl: tokenUrl.trim(),
            scopes: words(scopes),
          };
        const result = createManagedConnection.safeParse(input);
        if (!result.success) {
          setErrors(
            Object.fromEntries(
              result.error.issues.map((issue) => [issue.path.join("."), issue.message]),
            ),
          );
          return;
        }
        setErrors({});
        onSave(result.data);
      }}
    >
      {preset?.catalogEntry && (
        <div className="flex items-start gap-3">
          <ConnectionBadge entry={preset.catalogEntry} transport={preset.catalogEntry.transport} />
          <div className="grid min-w-0 gap-1">
            <p className="text-sm">{preset.catalogEntry.description}</p>
            <p className="text-xs text-muted-foreground">
              By {preset.catalogEntry.publisher} ·{" "}
              <TextLink href={preset.catalogEntry.docsUrl}>Setup guide</TextLink>
            </p>
          </div>
        </div>
      )}
      {preset?.catalogEntry?.note && (
        <SettingsNote icon={<Info />}>{preset.catalogEntry.note}</SettingsNote>
      )}
      {preset?.catalogEntry?.transport === "sse" && (
        <SettingsNote icon={<Info />}>
          SSE requires This desktop, or a provider-supported Streamable HTTP endpoint.
        </SettingsNote>
      )}
      <TextField
        id={`${id}-name`}
        label="Name"
        value={name}
        onChange={setName}
        error={errors.name}
      />
      <TextField
        id={`${id}-endpoint`}
        label="HTTPS endpoint"
        type="url"
        value={endpoint}
        onChange={setEndpoint}
        error={errors.endpoint}
        description="Streamable HTTP MCP endpoint, not a REST API URL."
      />
      <Field>
        <FieldLabel htmlFor={`${id}-auth`}>Authentication</FieldLabel>
        <OptionSelect
          value={auth}
          onChange={(value) => {
            setAuth(value);
            setSecret("");
          }}
          trigger={{ id: `${id}-auth` }}
          options={[
            { value: "none", label: "Anonymous" },
            { value: "bearer", label: "Bearer token" },
            { value: "header", label: "Fixed key header" },
            { value: "oauth", label: "Employee sign-in (OAuth)" },
          ]}
        />
      </Field>
      {auth === "header" && (
        <TextField
          id={`${id}-header`}
          label="Header name"
          value={headerName}
          onChange={setHeaderName}
          error={errors.headerName}
        />
      )}
      {auth === "oauth" && (
        <>
          <SettingsNote icon={<Info />}>
            Requires a registered OAuth app and trusted provider URLs. For dynamic registration, use
            This desktop.
          </SettingsNote>
          <TextField
            id={`${id}-client`}
            label="OAuth client ID"
            value={clientId}
            onChange={setClientId}
            error={errors["oauth.clientId"] ?? errors.oauth}
          />
          <TextField
            id={`${id}-authorization`}
            label="Authorization URL"
            type="url"
            value={authorizationUrl}
            onChange={setAuthorizationUrl}
            error={errors["oauth.authorizationUrl"]}
          />
          <TextField
            id={`${id}-token`}
            label="Token URL"
            type="url"
            value={tokenUrl}
            onChange={setTokenUrl}
            error={errors["oauth.tokenUrl"]}
          />
          <TextField
            id={`${id}-scopes`}
            label="Scopes"
            value={scopes}
            onChange={setScopes}
            error={errors["oauth.scopes"]}
            description="Space-separated maximum scopes."
          />
          <ManagedOAuthCallback id={`${id}-callback`} />
        </>
      )}
      {auth !== "none" && (
        <TextField
          id={`${id}-secret`}
          label={auth === "oauth" ? "OAuth client secret" : "Secret"}
          type="password"
          value={secret}
          onChange={setSecret}
          error={errors.secret}
          description={
            auth === "oauth"
              ? `${secretRequired ? "Required." : "Optional for public clients."} Not a user access or refresh token.`
              : "Write-only; never shown again."
          }
        />
      )}
      <TextField
        id={`${id}-tools`}
        label="Allowed tools"
        value={tools}
        onChange={setTools}
        error={errors.tools}
        description="Exact read-tool names, separated by spaces or commas. Empty blocks all tools; writes are blocked."
      />
      <SettingsNote icon={<Info />}>
        {auth !== "none" && "Credentials are stored on your workspace server. "}
        {custody}
      </SettingsNote>
    </FormDialog>
  );
}
