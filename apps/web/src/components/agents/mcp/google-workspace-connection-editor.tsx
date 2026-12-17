import { googleWorkspaceConnection } from "@substrate/contracts/mcp-connections/google";

import { useId, useState } from "react";

import { TextField } from "./form-fields";
import type { ManagedEditorProps } from "./managed-connection-editor";
import { ManagedOAuthCallback } from "./managed-oauth-callback";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SettingsNote } from "@/components/layout/settings-section";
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
import { z } from "zod";

const services = [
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
type Service = (typeof services)[number]["id"];

export function GoogleWorkspaceConnectionEditor({
  tier,
  pending,
  error,
  onSave,
  onClose,
}: ManagedEditorProps) {
  const id = useId();
  const [selected, setSelected] = useState<Service[]>(["drive"]);
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const chosen = services.filter((service) => selected.includes(service.id));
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
        if (!selected.length) {
          setErrors({ services: "Select at least one Google service." });
          return;
        }
        if (!clientId.trim()) {
          setErrors({ clientId: "Enter your Google OAuth client ID." });
          return;
        }
        if (!secret.trim()) {
          setErrors({ secret: "Enter your Google OAuth client secret." });
          return;
        }
        try {
          const input = googleWorkspaceConnection({
            tier,
            clientId: clientId.trim(),
            secret,
            services: selected,
          });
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
      <FieldSet>
        <FieldLegend>1. Choose services for read-only access</FieldLegend>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {services.map((service) => (
            <Field key={service.id} orientation="horizontal">
              <Checkbox
                id={`${id}-${service.id}`}
                checked={selected.includes(service.id)}
                onCheckedChange={(checked) =>
                  setSelected((current) =>
                    checked === true
                      ? [...current.filter((item) => item !== service.id), service.id]
                      : current.filter((item) => item !== service.id),
                  )
                }
              />
              <FieldContent>
                <FieldLabel htmlFor={`${id}-${service.id}`}>{service.name}</FieldLabel>
              </FieldContent>
            </Field>
          ))}
        </div>
        {errors.services && <FieldError>{errors.services}</FieldError>}
      </FieldSet>
      <FieldSet>
        <FieldLegend>2. Set up Google Cloud</FieldLegend>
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
            : Internal for your Google organization, or External with each sign-in account added as
            a test user.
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
        <ManagedOAuthCallback id={`${id}-callback`} />
      </FieldSet>
      <FieldSet>
        <FieldLegend>3. Paste app credentials</FieldLegend>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id={`${id}-client`}
            label="Google OAuth client ID"
            value={clientId}
            onChange={setClientId}
            error={errors.clientId}
          />
          <TextField
            id={`${id}-secret`}
            label="Google OAuth client secret"
            type="password"
            value={secret}
            onChange={setSecret}
            error={errors.secret}
          />
        </div>
      </FieldSet>
      <SettingsNote icon={<Info />}>
        Secrets and sign-ins stay on your workspace server. Only selected services request read
        access. External test apps may need sign-in again after seven days.{" "}
        <TextLink href="https://developers.google.com/workspace/guides/configure-mcp-servers">
          Google setup guide
        </TextLink>
      </SettingsNote>
    </FormDialog>
  );
}
