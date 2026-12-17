import type { ReactNode } from "react";

import { CopyButton } from "@/components/feedback/actions/copy-button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export function TextField({
  id,
  label,
  description,
  error,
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
  const hint = error ? undefined : description;
  const describedBy = error ? `${id}-error` : `${id}-description`;
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        {...props}
        id={id}
        autoComplete={props.type === "password" ? "new-password" : "off"}
        spellCheck={false}
        aria-invalid={!!error}
        aria-describedby={error || hint ? describedBy : undefined}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {error && <FieldError id={describedBy}>{error}</FieldError>}
      {hint && <FieldDescription id={describedBy}>{hint}</FieldDescription>}
    </Field>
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
    <Field>
      <FieldLabel htmlFor={id}>Redirect URI</FieldLabel>
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex w-full min-w-0 flex-1">
          <Input
            id={id}
            readOnly
            value={uri}
            spellCheck={false}
            aria-describedby={description ? `${id}-description` : undefined}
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
      {description && <FieldDescription id={`${id}-description`}>{description}</FieldDescription>}
    </Field>
  );
}
