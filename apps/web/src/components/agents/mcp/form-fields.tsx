import { useQuery } from "@tanstack/react-query";

import type { ComponentProps, ReactNode } from "react";

import { CopyButton } from "@/components/feedback/actions/copy-button";
import { LabeledField } from "@/components/forms/labeled-field";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { SettingsNote } from "@/components/layout/settings";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { managedMcpOptions } from "@/queries/agents/managed-mcp";
import { Info } from "lucide-react";

export function TextField({
  id,
  label,
  description,
  error,
  onChange,
  ...props
}: {
  id: string;
  label: string;
  description?: ReactNode;
  error?: string;
  value: string;
  placeholder?: string;
  maxLength?: number;
  required?: boolean;
  type?: "text" | "url" | "password";
  inputMode?: "numeric";
  onChange: (value: string) => void;
}) {
  return (
    <LabeledField
      id={id}
      label={label}
      description={description}
      invalid={Boolean(error)}
      errorMessage={error}
      renderControl={({ id: controlId, invalid, describedBy }) => (
        <Input
          {...props}
          id={controlId}
          autoComplete={props.type === "password" ? "new-password" : "off"}
          spellCheck={false}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    />
  );
}

export function SegmentedField<T extends string>({
  legend,
  description,
  fit = false,
  ...control
}: { legend: string; description?: ReactNode; fit?: boolean } & Omit<
  ComponentProps<typeof SegmentedControl<T>>,
  "aria-label"
>) {
  return (
    <FieldSet>
      <FieldLegend>{legend}</FieldLegend>
      <div className={fit ? "w-fit" : "max-w-full overflow-x-auto p-1"}>
        <SegmentedControl aria-label={legend} {...control} />
      </div>
      {description && <FieldDescription>{description}</FieldDescription>}
    </FieldSet>
  );
}

/** The loopback or server callback address an owner registers in their own OAuth app. */
export function RedirectUri(props: { id: string; uri: string; description?: ReactNode }) {
  return (
    <LabeledField
      id={props.id}
      label="Redirect URI"
      description={props.description}
      renderControl={({ id: controlId, describedBy }) => (
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex w-full min-w-0 flex-1">
            <Input
              id={controlId}
              readOnly
              value={props.uri}
              spellCheck={false}
              aria-describedby={describedBy}
              onFocus={(event) => event.currentTarget.select()}
            />
          </div>
          <CopyButton
            size="icon"
            grouped
            label="Copy redirect URI"
            successMessage="Redirect URI copied"
            errorMessage="Couldn't copy the redirect URI"
            onCopy={() => navigator.clipboard.writeText(props.uri)}
          />
        </div>
      )}
    />
  );
}

export function ManagedOAuthCallback({ id }: { id: string }) {
  const { userId, organizationId } = useWorkspaceScope();
  const list = useQuery(managedMcpOptions(userId, organizationId));
  const uri = list.data?.oauthRedirectUri;
  if (!uri) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {list.error
          ? "Couldn't load the server callback URL. Close and try again."
          : "Loading server callback URL…"}
      </p>
    );
  }
  return <RedirectUri id={id} uri={uri} />;
}

export function TierCredentialNote({
  tier,
  anonymous = false,
  anonymousMessage = "No sign-in required.",
  suffix,
}: {
  tier: "workspace" | "personal";
  anonymous?: boolean;
  anonymousMessage?: string;
  suffix?: ReactNode;
}) {
  const scope =
    tier === "personal" ? "Private to you in this workspace." : "Agents share this credential.";
  return (
    <SettingsNote icon={<Info />}>
      {anonymous ? anonymousMessage : `Credentials are stored on your workspace server. ${scope}`}
      {suffix && <> {suffix}</>}
    </SettingsNote>
  );
}
