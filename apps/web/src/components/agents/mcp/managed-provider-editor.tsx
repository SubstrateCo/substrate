import { useId, useState } from "react";

import { ConnectionBadge } from "./connection-badge";
import { TextField } from "./form-fields";
import type { ManagedEditorProps } from "./managed-connection-editor";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { OptionSelect } from "@/components/forms/option-select";
import { SettingsNote } from "@/components/layout/settings-section";
import { Field, FieldLabel } from "@/components/ui/field";
import { TextLink } from "@/components/ui/text-link";
import { managedProviderConnection, type ManagedMcpPreset } from "@/lib/agents/mcp/managed-presets";
import { Info } from "lucide-react";
import { z } from "zod";

export function ManagedProviderEditor({
  tier,
  preset,
  pending,
  error,
  onSave,
  onClose,
}: ManagedEditorProps & { preset: ManagedMcpPreset }) {
  const id = useId();
  const [auth, setAuth] = useState(preset.setup.auth);
  const [secret, setSecret] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const method = preset.catalogEntry?.auth.find((item) => item.type === "token");
  const github = preset.provider === "github";
  let instructions = "Create an Exa API key to use your account's limits.";
  if (github)
    instructions =
      "Create a fine-grained token. Select only the repositories and read permissions your agent needs.";
  else if (preset.provider === "google-developer-knowledge")
    instructions =
      "Enable the Developer Knowledge API in your Google Cloud project, then create an API key restricted to that API.";
  return (
    <FormDialog
      title={`New ${preset.name} connection`}
      saveLabel="Create connection"
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        try {
          const input = managedProviderConnection(preset, tier, secret, auth);
          setErrors({});
          onSave(input);
        } catch (failure) {
          if (!(failure instanceof z.ZodError)) throw failure;
          setErrors(
            Object.fromEntries(
              failure.issues.map((issue) => [issue.path.join("."), issue.message]),
            ),
          );
        }
      }}
    >
      <div className="flex items-start gap-3">
        {preset.catalogEntry && <ConnectionBadge entry={preset.catalogEntry} transport="http" />}
        <p className="text-sm text-muted-foreground">{preset.description}</p>
      </div>
      {preset.provider === "exa" && (
        <Field>
          <FieldLabel htmlFor={`${id}-auth`}>Access</FieldLabel>
          <OptionSelect
            value={auth}
            onChange={(value) => {
              setAuth(value);
              setSecret("");
              setErrors({});
            }}
            trigger={{ id: `${id}-auth` }}
            options={[
              { value: "none", label: "Free access" },
              { value: "header", label: "My API key" },
            ]}
          />
        </Field>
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
            id={`${id}-secret`}
            label={github ? "Personal access token" : "API key"}
            type="password"
            value={secret}
            onChange={setSecret}
            error={errors.secret}
            description="Write-only; never shown again."
          />
        </>
      )}
      <SettingsNote icon={<Info />}>
        {auth === "none"
          ? "Free access has shared rate limits. Switch to your API key for account limits."
          : `Credentials are stored on your workspace server. ${tier === "personal" ? "Private to you in this workspace." : "Agents share this credential."}`}
      </SettingsNote>
    </FormDialog>
  );
}
