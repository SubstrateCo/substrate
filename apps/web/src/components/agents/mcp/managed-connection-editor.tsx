import {
  createManagedConnection,
  type CreateManagedConnection,
} from "@substrate/contracts/mcp-connections";

import { useState } from "react";

import { ConnectionBadge } from "./connection-badge";
import { parseFieldErrors, useFormFields, zodFieldErrors } from "./connection-labels";
import { TextField, TierCredentialNote } from "./form-fields";
import { ExcelConnectionEditor, GoogleWorkspaceConnectionEditor } from "./managed-oauth-editors";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SelectField } from "@/components/forms/select-field";
import { TextLink } from "@/components/ui/text-link";
import { managedProviderConnection, type ManagedMcpPreset } from "@/lib/agents/mcp/managed-presets";

export type ManagedEditorProps = {
  tier: "workspace" | "personal";
  preset?: ManagedMcpPreset;
  pending: boolean;
  error: Error | null;
  onSave: (input: CreateManagedConnection) => void;
  onClose: () => void;
};

const providerInstructions = {
  github:
    "Create a fine-grained token. Select only the repositories and read permissions your agent needs.",
  "google-developer-knowledge":
    "Enable the Developer Knowledge API in your Google Cloud project, then create an API key restricted to that API.",
} as const;

export function ManagedConnectionEditor(props: ManagedEditorProps) {
  if (props.preset?.provider === "excel") return <ExcelConnectionEditor {...props} />;
  if (props.preset?.provider === "google-workspace")
    return <GoogleWorkspaceConnectionEditor {...props} />;
  if (props.preset) return <ManagedProviderEditor {...props} preset={props.preset} />;
  return <CustomConnectionEditor {...props} />;
}

function ManagedProviderEditor({
  tier,
  preset,
  pending,
  error,
  onSave,
  onClose,
}: ManagedEditorProps & { preset: ManagedMcpPreset }) {
  const [auth, setAuth] = useState(preset.setup.auth);
  const f = useFormFields({ secret: "" });
  const method = preset.catalogEntry?.auth.find((item) => item.type === "token");
  const github = preset.provider === "github";
  const instructions =
    preset.provider === "github" || preset.provider === "google-developer-knowledge"
      ? providerInstructions[preset.provider]
      : "Create an Exa API key to use your account's limits.";

  return (
    <FormDialog
      title={`New ${preset.name} connection`}
      saveLabel="Create connection"
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        const parsed = parseFieldErrors(() =>
          managedProviderConnection(preset, tier, f.values.secret, auth),
        );
        if (!parsed.ok) return f.setErrors(parsed.errors);
        f.setErrors({});
        onSave(parsed.value);
      }}
    >
      <div className="flex items-start gap-3">
        {preset.catalogEntry && <ConnectionBadge entry={preset.catalogEntry} transport="http" />}
        <p className="text-sm text-muted-foreground">{preset.description}</p>
      </div>
      {preset.provider === "exa" && (
        <SelectField
          label="Access"
          value={auth}
          onChange={(value) => {
            setAuth(value);
            f.set("secret", "");
            f.setErrors({});
          }}
          options={[
            { value: "none", label: "Free access" },
            { value: "header", label: "My API key" },
          ]}
        />
      )}
      {auth !== "none" && (
        <>
          <p className="text-sm text-muted-foreground">
            {instructions}{" "}
            {method?.type === "token" && (
              <TextLink href={method.setupUrl}>
                {github ? "Create token" : "Create API key"}
              </TextLink>
            )}
          </p>
          <TextField
            {...f.bind("secret")}
            label={github ? "Personal access token" : "API key"}
            type="password"
            description="Write-only; never shown again."
          />
        </>
      )}
      <TierCredentialNote
        tier={tier}
        anonymous={auth === "none"}
        anonymousMessage="Free access has shared rate limits. Switch to your API key for account limits."
      />
    </FormDialog>
  );
}

function CustomConnectionEditor({ tier, pending, error, onSave, onClose }: ManagedEditorProps) {
  const f = useFormFields({ name: "", endpoint: "", secret: "" });
  const [auth, setAuth] = useState<"none" | "bearer" | "header">("none");
  const [headerName, setHeaderName] = useState("X-API-Key");

  return (
    <FormDialog
      title="New custom connection"
      saveLabel="Create connection"
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        const input: CreateManagedConnection = {
          name: f.values.name,
          tier,
          endpoint: f.values.endpoint.trim(),
          auth,
          tools: [],
        };
        if (auth === "header") input.headerName = headerName.trim();
        if (auth !== "none") input.secret = f.values.secret;
        const result = createManagedConnection.safeParse(input);
        if (!result.success) return f.setErrors(zodFieldErrors(result.error));
        f.setErrors({});
        onSave(result.data);
      }}
    >
      <TextField {...f.bind("name")} label="Name" />
      <TextField
        {...f.bind("endpoint")}
        label="HTTPS endpoint"
        type="url"
        description="Streamable HTTP MCP endpoint, not a REST API URL."
      />
      <SelectField
        label="Authentication"
        value={auth}
        onChange={(value) => {
          setAuth(value);
          f.set("secret", "");
          f.setErrors({});
        }}
        options={[
          { value: "none", label: "Anonymous" },
          { value: "bearer", label: "Bearer token" },
          { value: "header", label: "API key header" },
        ]}
      />
      {auth === "header" && (
        <SelectField
          label="Header name"
          value={headerName}
          onChange={setHeaderName}
          options={["X-API-Key", "Api-Key", "X-Goog-Api-Key"].map((value) => ({
            value,
            label: value,
          }))}
        />
      )}
      {auth !== "none" && (
        <TextField
          {...f.bind("secret")}
          label={auth === "bearer" ? "Bearer token" : "API key"}
          type="password"
          description="Write-only; never shown again."
        />
      )}
      <TierCredentialNote
        tier={tier}
        anonymous={auth === "none"}
        suffix="For guided account sign-in, choose a supported provider."
      />
    </FormDialog>
  );
}
