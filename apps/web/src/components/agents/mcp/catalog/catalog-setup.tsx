import {
  mcpOAuthRedirectUri,
  type McpCatalogAuth,
  type McpCatalogEntry,
} from "@substrate/contracts/harness-runtime";

import { ConnectionBadge } from "../connection-badge";
import { RedirectUri, TextField } from "../editor/form-fields";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { SettingsNote } from "@/components/layout/settings-section";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { TextLink } from "@/components/ui/text-link";
import type { CatalogSetupErrors, CatalogSetupValues } from "@/lib/agents/mcp/catalog-setup";
import { Info } from "lucide-react";

function methodLabel(auth: McpCatalogAuth) {
  switch (auth.type) {
    case "oauth":
      return "Browser sign-in";
    case "oauth-client":
      return "Your OAuth app";
    case "token":
      return auth.label;
  }
}

function MethodFields({
  id,
  entry,
  auth,
  values,
  errors,
  onChange,
}: {
  id: string;
  entry: McpCatalogEntry;
  auth: McpCatalogAuth;
  values: CatalogSetupValues;
  errors?: CatalogSetupErrors;
  onChange: (change: Partial<CatalogSetupValues>) => void;
}) {
  switch (auth.type) {
    case "oauth":
      return (
        <p className="text-sm text-muted-foreground">
          Substrate opens {entry.name} in your browser. Sign in there to connect your account.
        </p>
      );
    case "token":
      return (
        <TextField
          id={`${id}-token`}
          label={auth.label}
          type="password"
          required
          maxLength={20000}
          value={values.token}
          error={errors?.token}
          description={
            <>
              Substrate keeps it in this desktop’s vault.{" "}
              <TextLink href={auth.setupUrl}>Get a key</TextLink>
            </>
          }
          onChange={(token) => onChange({ token })}
        />
      );
    case "oauth-client":
      return (
        <>
          <ol className="grid list-decimal gap-1.5 pl-5 text-sm text-muted-foreground">
            <li>
              <TextLink href={auth.setupUrl}>Create an OAuth app</TextLink> for {entry.name}.
            </li>
            <li>Add this redirect URI to the app.</li>
            <li>
              Enter the app&apos;s client ID
              {auth.clientSecret === "required" ? " and secret" : ""}.
            </li>
          </ol>
          <RedirectUri id={`${id}-redirect`} uri={mcpOAuthRedirectUri()} />
          <TextField
            id={`${id}-client-id`}
            label="Client ID"
            required
            maxLength={500}
            value={values.clientId}
            error={errors?.clientId}
            onChange={(clientId) => onChange({ clientId })}
          />
          <TextField
            id={`${id}-client-secret`}
            label="Client secret"
            type="password"
            required={auth.clientSecret === "required"}
            placeholder={auth.clientSecret === "optional" ? "Optional" : undefined}
            maxLength={20000}
            value={values.clientSecret}
            error={errors?.clientSecret}
            onChange={(clientSecret) => onChange({ clientSecret })}
          />
        </>
      );
  }
}

/** How to connect one catalog entry. */
export function CatalogSetup({
  id,
  entry,
  logo,
  values,
  errors,
  onChange,
}: {
  id: string;
  entry: McpCatalogEntry;
  /** The entry's logo as a data URI. */
  logo?: string;
  values: CatalogSetupValues;
  errors?: CatalogSetupErrors;
  onChange: (change: Partial<CatalogSetupValues>) => void;
}) {
  const auth = entry.auth[values.method] ?? entry.auth[0];
  const methods = entry.auth.map((option, index) => ({
    value: String(index),
    label: methodLabel(option),
  }));
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex min-w-0 items-start gap-3">
        <ConnectionBadge
          entry={entry}
          transport={entry.transport}
          icon={logo}
          className="size-10"
        />
        <div className="grid min-w-0 gap-1">
          <p className="text-sm text-muted-foreground">{entry.description}</p>
          <p className="text-xs text-muted-foreground">
            By {entry.publisher}. <TextLink href={entry.docsUrl}>Read the docs</TextLink>
          </p>
        </div>
      </div>
      {entry.note && <SettingsNote icon={<Info />}>{entry.note}</SettingsNote>}
      {methods.length > 1 && (
        <FieldSet className="min-w-0">
          <FieldLegend variant="label">How to connect</FieldLegend>
          <div className="max-w-full overflow-x-auto">
            <SegmentedControl
              aria-label="How to connect"
              value={String(values.method)}
              options={methods}
              onValueChange={(method) => onChange({ method: Number(method) })}
            />
          </div>
        </FieldSet>
      )}
      <MethodFields
        id={id}
        entry={entry}
        auth={auth}
        values={values}
        errors={errors}
        onChange={onChange}
      />
    </div>
  );
}
