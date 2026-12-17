import type { CreateManagedConnection } from "@substrate/contracts/mcp-connections";
import {
  createExcelOAuthPreset,
  EXCEL_CONSENT_NOTICE,
  EXCEL_MAX_CELLS,
} from "@substrate/contracts/mcp-connections/excel";

import { useId, useState } from "react";

import { TextField } from "./form-fields";
import { ManagedOAuthCallback } from "./managed-oauth-callback";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SettingsNote } from "@/components/layout/settings-section";
import { TextLink } from "@/components/ui/text-link";
import { Info } from "lucide-react";
import { z } from "zod";

export function ExcelConnectionEditor({
  tier,
  pending,
  error,
  onSave,
  onClose,
}: {
  tier: "workspace" | "personal";
  pending: boolean;
  error: Error | null;
  onSave: (input: CreateManagedConnection) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState("Excel via Microsoft Graph");
  const [tenantId, setTenantId] = useState("");
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <FormDialog
      title="New Excel connection"
      saveLabel="Create connection"
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        try {
          const input = createExcelOAuthPreset({
            tier,
            name: name.trim(),
            tenantId: tenantId.trim(),
            clientId: clientId.trim(),
          });
          if (!secret || /[\r\n]/.test(secret)) {
            setErrors({ secret: "Enter a client secret without line breaks." });
            return;
          }
          setErrors({});
          onSave({ ...input, secret, tools: [] });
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
      <ol className="grid list-decimal gap-2 pl-4 text-sm text-muted-foreground">
        <li>
          In <TextLink href="https://entra.microsoft.com/">Microsoft Entra</TextLink>, register a
          single-tenant application.
        </li>
        <li>Add a Web redirect URI using the server callback URL below.</li>
        <li>
          Add delegated Microsoft Graph Files.ReadWrite and offline_access permissions. Grant your
          organization&apos;s required consent. Microsoft requires write consent even though this
          adapter only reads.
        </li>
        <li>Create a client secret. Copy its value, not its secret ID.</li>
      </ol>
      <ManagedOAuthCallback id={`${id}-callback`} />
      <TextField
        id={`${id}-name`}
        label="Name"
        value={name}
        onChange={setName}
        error={errors.name}
      />
      <TextField
        id={`${id}-tenant`}
        label="Microsoft tenant ID"
        value={tenantId}
        onChange={setTenantId}
        error={errors.tenantId}
        description="Directory tenant UUID, not “common” or “organizations”."
      />
      <TextField
        id={`${id}-client`}
        label="OAuth client ID"
        value={clientId}
        onChange={setClientId}
        error={errors.clientId}
        description="Registered confidential Entra application."
      />
      <TextField
        id={`${id}-secret`}
        label="OAuth client secret"
        type="password"
        value={secret}
        onChange={setSecret}
        error={errors.secret}
        description="Required; not a user access or refresh token."
      />
      <SettingsNote icon={<Info />}>
        {EXCEL_CONSENT_NOTICE} Up to {EXCEL_MAX_CELLS} cells per read.
      </SettingsNote>
      <SettingsNote icon={<Info />}>
        Client secrets and sign-ins are stored on your workspace server. Each user signs in
        separately.
      </SettingsNote>
    </FormDialog>
  );
}
