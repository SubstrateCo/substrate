import {
  createManagedConnection,
  type CreateManagedConnection,
} from "@substrate/contracts/mcp-connections";

import { useId, useState } from "react";

import { ExcelConnectionEditor } from "./excel-connection-editor";
import { TextField } from "./form-fields";
import { GoogleWorkspaceConnectionEditor } from "./google-workspace-connection-editor";
import { ManagedProviderEditor } from "./managed-provider-editor";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { OptionSelect } from "@/components/forms/option-select";
import { SettingsNote } from "@/components/layout/settings-section";
import { Field, FieldLabel } from "@/components/ui/field";
import type { ManagedMcpPreset } from "@/lib/agents/mcp/managed-presets";
import { Info } from "lucide-react";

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
            setErrors({});
          }}
          trigger={{ id: `${id}-auth` }}
          options={[
            { value: "none", label: "Anonymous" },
            { value: "bearer", label: "Bearer token" },
            { value: "header", label: "API key header" },
          ]}
        />
      </Field>
      {auth === "header" && (
        <Field>
          <FieldLabel htmlFor={`${id}-header`}>Header name</FieldLabel>
          <OptionSelect
            value={headerName}
            onChange={setHeaderName}
            trigger={{ id: `${id}-header` }}
            options={["X-API-Key", "Api-Key", "X-Goog-Api-Key"].map((value) => ({
              value,
              label: value,
            }))}
          />
        </Field>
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
      <SettingsNote icon={<Info />}>
        {auth === "none"
          ? "No sign-in required."
          : `Credentials are stored on your workspace server. ${tier === "personal" ? "Private to you in this workspace." : "Agents share this credential."}`}{" "}
        For guided account sign-in, choose a supported provider.
      </SettingsNote>
    </FormDialog>
  );
}
