import {
  createManagedConnection,
  type CreateManagedConnection,
} from "@substrate/contracts/mcp-connections";

import { useId, useState } from "react";

import { zodFieldErrors } from "./connection-labels";
import { ExcelConnectionEditor } from "./excel-connection-editor";
import { TextField, TierCredentialNote } from "./form-fields";
import { GoogleWorkspaceConnectionEditor } from "./google-workspace-connection-editor";
import { ManagedProviderEditor } from "./managed-provider-editor";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SelectField } from "@/components/forms/select-field";
import type { ManagedMcpPreset } from "@/lib/agents/mcp/managed-presets";

export type ManagedEditorProps = {
  tier: "workspace" | "personal";
  preset?: ManagedMcpPreset;
  pending: boolean;
  error: Error | null;
  onSave: (input: CreateManagedConnection) => void;
  onClose: () => void;
};

export function ManagedConnectionEditor(props: ManagedEditorProps) {
  if (props.preset?.provider === "excel") return <ExcelConnectionEditor {...props} />;
  if (props.preset?.provider === "google-workspace")
    return <GoogleWorkspaceConnectionEditor {...props} />;
  if (props.preset) return <ManagedProviderEditor {...props} preset={props.preset} />;
  return <CustomConnectionEditor {...props} />;
}

function CustomConnectionEditor({ tier, pending, error, onSave, onClose }: ManagedEditorProps) {
  const id = useId();
  const [name, setName] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [auth, setAuth] = useState<"none" | "bearer" | "header">("none");
  const [headerName, setHeaderName] = useState("X-API-Key");
  const [secret, setSecret] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <FormDialog
      title="New custom connection"
      saveLabel="Create connection"
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        const input: CreateManagedConnection = {
          name,
          tier,
          endpoint: endpoint.trim(),
          auth,
          tools: [],
        };
        if (auth === "header") input.headerName = headerName.trim();
        if (auth !== "none") input.secret = secret;
        const result = createManagedConnection.safeParse(input);
        if (!result.success) {
          setErrors(zodFieldErrors(result.error));
          return;
        }
        setErrors({});
        onSave(result.data);
      }}
    >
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
      <SelectField
        label="Authentication"
        value={auth}
        onChange={(value) => {
          setAuth(value);
          setSecret("");
          setErrors({});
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
          id={`${id}-secret`}
          label={auth === "bearer" ? "Bearer token" : "API key"}
          type="password"
          value={secret}
          onChange={setSecret}
          error={errors.secret}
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
