import {
  createExcelOAuthPreset,
  EXCEL_CONSENT_NOTICE,
  EXCEL_MAX_CELLS,
} from "@substrate/contracts/mcp-connections/excel";
import { googleWorkspaceConnection } from "@substrate/contracts/mcp-connections/google";

import { useState } from "react";

import { parseFieldErrors, useFormFields } from "./connection-labels";
import { ManagedOAuthCallback, TextField } from "./form-fields";
import type { ManagedEditorProps } from "./managed-connection-editor";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SettingsNote } from "@/components/layout/settings";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { TextLink } from "@/components/ui/text-link";
import { Info } from "lucide-react";

const googleServices = [
  {
    id: "drive",
    name: "Drive",
    api: "Google Drive API",
    product: "drive.googleapis.com",
    mcp: "drivemcp.googleapis.com",
  },
  {
    id: "gmail",
    name: "Gmail",
    api: "Gmail API",
    product: "gmail.googleapis.com",
    mcp: "gmailmcp.googleapis.com",
  },
  {
    id: "calendar",
    name: "Calendar",
    api: "Google Calendar API",
    product: "calendar-json.googleapis.com",
    mcp: "calendarmcp.googleapis.com",
  },
  {
    id: "sheets",
    name: "Sheets",
    api: "Google Sheets API",
    product: "sheets.googleapis.com",
    mcp: "sheetsmcp.googleapis.com",
  },
] as const;

type GoogleService = (typeof googleServices)[number]["id"];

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

export function GoogleWorkspaceConnectionEditor({
  tier,
  pending,
  error,
  onSave,
  onClose,
}: ManagedEditorProps) {
  const f = useFormFields({ clientId: "", secret: "" });
  const [selected, setSelected] = useState<GoogleService[]>(["drive"]);
  const chosen = googleServices.filter((service) => selected.includes(service.id));
  const enableUrl = `https://console.cloud.google.com/flows/enableapi?apiid=${chosen.flatMap((service) => [service.mcp, service.product]).join(",")}`;

  return (
    <FormDialog
      title="New Google Workspace connection"
      saveLabel="Create connection"
      size="lg"
      description={
        tier === "personal"
          ? "Private to you in this workspace. Sign in with your Google account."
          : "Available to this workspace. Each member signs in with their own Google account."
      }
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        if (!selected.length)
          return f.setErrors({ services: "Select at least one Google service." });
        if (!f.values.clientId.trim())
          return f.setErrors({ clientId: "Enter your Google OAuth client ID." });
        if (!f.values.secret.trim())
          return f.setErrors({ secret: "Enter your Google OAuth client secret." });
        const parsed = parseFieldErrors(() =>
          googleWorkspaceConnection({
            tier,
            clientId: f.values.clientId.trim(),
            secret: f.values.secret,
            services: selected,
          }),
        );
        if (!parsed.ok) return f.setErrors(parsed.errors);
        f.setErrors({});
        onSave(parsed.value);
      }}
    >
      <FieldSet>
        <FieldLegend>1. Choose services for read-only access</FieldLegend>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {googleServices.map((service) => (
            <Field key={service.id} orientation="horizontal">
              <Checkbox
                id={`${f.id}-${service.id}`}
                checked={selected.includes(service.id)}
                onCheckedChange={(checked) =>
                  setSelected((current) => {
                    const without = current.filter((item) => item !== service.id);
                    return checked === true ? [...without, service.id] : without;
                  })
                }
              />
              <FieldContent>
                <FieldLabel htmlFor={`${f.id}-${service.id}`}>{service.name}</FieldLabel>
              </FieldContent>
            </Field>
          ))}
        </div>
        {f.errors.services && <FieldError>{f.errors.services}</FieldError>}
      </FieldSet>
      <FieldSet>
        <FieldLegend>2. Set up Google Cloud</FieldLegend>
        {tier === "personal" ? (
          <ol className="grid list-decimal gap-2 pl-4 text-sm text-muted-foreground">
            <li>
              <TextLink href="https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=web&isAgent=true">
                Set up Google Personal mode
              </TextLink>{" "}
              with the Google account you want to connect. Only that account can sign in.
            </li>
            <li>
              Create or select a Personal mode project. Keep <strong>Web application</strong> and{" "}
              <strong>Use this client for an AI-powered agent</strong> selected.
            </li>
            <li>
              Add the URL below under <strong>Authorized redirect URIs</strong>. Finish setup and
              copy the client ID and secret.
            </li>
          </ol>
        ) : (
          <ul className="grid list-disc gap-2 pl-4 text-sm text-muted-foreground">
            <li>
              <TextLink href="https://console.cloud.google.com/projectcreate">
                Create or select a project
              </TextLink>
              .{" "}
              {chosen.length > 0 && (
                <>
                  <TextLink href={enableUrl}>Enable services and APIs</TextLink>:{" "}
                  {chosen.map((service) => `${service.name} MCP API + ${service.api}`).join("; ")}.
                </>
              )}
            </li>
            <li>
              Set up the{" "}
              <TextLink href="https://console.cloud.google.com/auth/overview">
                consent screen
              </TextLink>
              : choose Internal for your Google organization or External for other accounts. For
              External apps in Testing, add each sign-in account under Audience → Test users.
            </li>
            <li>
              <TextLink href="https://console.cloud.google.com/auth/clients/create">
                Create an OAuth client
              </TextLink>
              : <strong>Web application</strong>. Select{" "}
              <strong>Use this client for an AI-powered agent</strong>. Add this{" "}
              <strong>Authorized redirect URI</strong>:
            </li>
          </ul>
        )}
        <ManagedOAuthCallback id={`${f.id}-callback`} />
        <SettingsNote icon={<Info />}>
          Google may show the redirect domain (such as substrateco.xyz) during sign-in. The
          connection still uses your OAuth client.
        </SettingsNote>
      </FieldSet>
      <FieldSet>
        <FieldLegend>3. Paste app credentials</FieldLegend>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField {...f.bind("clientId")} label="Google OAuth client ID" />
          <TextField {...f.bind("secret")} label="Google OAuth client secret" type="password" />
        </div>
      </FieldSet>
      <SettingsNote icon={<Info />}>
        Secrets and sign-ins stay on your workspace server. Only selected services request read
        access.{" "}
        {tier === "workspace" && "External test apps may need sign-in again after seven days. "}
        <TextLink href="https://developers.google.com/workspace/guides/configure-mcp-servers">
          Google setup guide
        </TextLink>
      </SettingsNote>
    </FormDialog>
  );
}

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
