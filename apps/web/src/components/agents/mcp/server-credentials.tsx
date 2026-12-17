import { catalogTokenForUrl, type McpConnection } from "@substrate/contracts/harness-runtime";

import { useId, useState } from "react";

import { mcpErrorMessage } from "./connection-labels";
import { TextField } from "./form-fields";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { Button } from "@/components/ui/button";
import { TextLink } from "@/components/ui/text-link";

export type CredentialChallenge = {
  scheme: "basic" | "bearer" | "catalog";
  connection: McpConnection;
};

export function ServerCredentials({
  scheme,
  url,
  name,
  pending,
  error,
  onClose,
  onRestoreFocus,
  onBack,
  onSubmit,
}: {
  scheme: CredentialChallenge["scheme"];
  url: string;
  name: string;
  pending: boolean;
  error?: Error | null;
  onClose: () => void;
  onRestoreFocus?: () => void;
  onBack: () => void;
  onSubmit: (header: string, value: string) => void;
}) {
  const id = useId();
  const [username, setUsername] = useState("");
  const [secret, setSecret] = useState("");
  const basic = scheme === "basic";
  const catalog = scheme === "catalog" ? catalogTokenForUrl(url) : undefined;
  const prefix = catalog?.prefix ?? "Bearer ";
  const token = prefix === "Bearer " ? secret.trim().replace(/^Bearer\s+/i, "") : secret.trim();
  const invalidName = basic && username.includes(":");
  const disabled = basic ? !username || invalidName || !secret : !token;
  return (
    <FormDialog
      title={`Connect to ${name}`}
      description={`Enter credentials for ${new URL(url).origin}. Substrate stores them in this desktop’s vault.`}
      saveLabel="Connect"
      pending={pending}
      disabled={disabled}
      error={error ? mcpErrorMessage(error, "Could not verify your credentials.") : null}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => {
        if (disabled) return;
        if (basic) {
          const bytes = new TextEncoder().encode(`${username}:${secret}`);
          onSubmit("Authorization", `Basic ${btoa(String.fromCharCode(...bytes))}`);
        } else onSubmit(catalog?.header ?? "Authorization", `${prefix}${token}`);
      }}
    >
      {basic && (
        <TextField
          id={`${id}-username`}
          label="Username"
          required
          value={username}
          onChange={setUsername}
          maxLength={512}
          error={invalidName ? "A username cannot contain a colon." : undefined}
        />
      )}
      <TextField
        id={`${id}-secret`}
        label={basic ? "Password" : (catalog?.label ?? "Access token")}
        description={
          catalog && (
            <TextLink href={catalog.setupUrl}>Get your {catalog.label.toLowerCase()}</TextLink>
          )
        }
        type="password"
        required
        value={secret}
        onChange={setSecret}
        maxLength={basic ? 4000 : 19993}
      />
      <div className="flex w-fit shrink-0">
        <Button type="button" variant="outline" size="sm" onClick={onBack}>
          Back to server settings
        </Button>
      </div>
    </FormDialog>
  );
}
