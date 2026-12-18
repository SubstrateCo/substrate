import type { ReactNode } from "react";

import { CopyButton } from "@/components/feedback/actions/copy-button";
import { LabeledField } from "@/components/forms/labeled-field";
import { SettingsNote } from "@/components/layout/settings";
import { Input } from "@/components/ui/input";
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

/** The loopback address an owner registers in their own OAuth app. */
export function RedirectUri({
  id,
  uri,
  description,
}: {
  id: string;
  uri: string;
  /** Leave out where nearby steps already say what to do with the URI. */
  description?: ReactNode;
}) {
  return (
    <LabeledField
      id={id}
      label="Redirect URI"
      description={description}
      renderControl={({ id: controlId, describedBy }) => (
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex w-full min-w-0 flex-1">
            <Input
              id={controlId}
              readOnly
              value={uri}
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
            onCopy={() => navigator.clipboard.writeText(uri)}
          />
        </div>
      )}
    />
  );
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
  return (
    <SettingsNote icon={<Info />}>
      {anonymous
        ? anonymousMessage
        : `Credentials are stored on your workspace server. ${tier === "personal" ? "Private to you in this workspace." : "Agents share this credential."}`}
      {suffix && <> {suffix}</>}
    </SettingsNote>
  );
}
