import {
  createExcelOAuthPreset,
  EXCEL_CONSENT_NOTICE,
  EXCEL_MAX_CELLS,
} from "@substrate/contracts/mcp-connections/excel";

import { parseFieldErrors, useFormFields } from "./connection-labels";
import { ManagedOAuthCallback, TextField } from "./form-fields";
import type { ManagedEditorProps } from "./managed-connection-editor";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SettingsNote } from "@/components/layout/settings";
import { TextLink } from "@/components/ui/text-link";
import { Info } from "lucide-react";

const excelFields = [
  { key: "name", label: "Name" },
  {
    key: "tenantId",
    label: "Microsoft tenant ID",
    description: "Directory tenant UUID, not “common” or “organizations”.",
  },
  {
    key: "clientId",
    label: "OAuth client ID",
    description: "Registered confidential Entra application.",
  },
  {
    key: "secret",
    label: "OAuth client secret",
    type: "password" as const,
    description: "Required; not a user access or refresh token.",
  },
] as const;

export function ExcelConnectionEditor({
  tier,
  pending,
  error,
  onSave,
  onClose,
}: ManagedEditorProps) {
  const f = useFormFields({
    name: "Excel via Microsoft Graph",
    tenantId: "",
    clientId: "",
    secret: "",
  });

  return (
    <FormDialog
      title="New Excel connection"
      saveLabel="Create connection"
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        const parsed = parseFieldErrors(() =>
          createExcelOAuthPreset({
            tier,
            name: f.values.name.trim(),
            tenantId: f.values.tenantId.trim(),
            clientId: f.values.clientId.trim(),
          }),
        );
        if (!parsed.ok) return f.setErrors(parsed.errors);
        if (!f.values.secret || /[\r\n]/.test(f.values.secret))
          return f.setErrors({ secret: "Enter a client secret without line breaks." });
        f.setErrors({});
        onSave({ ...parsed.value, secret: f.values.secret, tools: [] });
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
      <ManagedOAuthCallback id={`${f.id}-callback`} />
      {excelFields.map(({ key, ...props }) => (
        <TextField key={key} {...f.bind(key)} {...props} />
      ))}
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
