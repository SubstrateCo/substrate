import type { ReactNode } from "react";

import { CopyButton } from "@/components/feedback/copy-button";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Plus, X } from "lucide-react";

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
  const describedBy = [error && `${id}-error`, hint && `${id}-description`]
    .filter(Boolean)
    .join(" ");
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        {...props}
        id={id}
        autoComplete={props.type === "password" ? "new-password" : "off"}
        spellCheck={false}
        aria-invalid={!!error}
        aria-describedby={describedBy || undefined}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
      {hint && <FieldDescription id={`${id}-description`}>{hint}</FieldDescription>}
    </Field>
  );
}

export function RemoveRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={label} onClick={onClick}>
          <X />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function RowGroup({
  id,
  title,
  description,
  addLabel,
  onAdd,
  children,
}: {
  id: string;
  title: string;
  description: ReactNode;
  addLabel: string;
  onAdd: () => void;
  children: ReactNode[];
}) {
  return (
    <FieldSet id={id} className="min-w-0">
      <FieldLegend variant="label">{title}</FieldLegend>
      <FieldDescription>{description}</FieldDescription>
      {children.length > 0 && <ul className="grid min-w-0 gap-2">{children}</ul>}
      <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={onAdd}>
        <Plus />
        {addLabel}
      </Button>
    </FieldSet>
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
        <Input
          id={id}
          readOnly
          value={uri}
          spellCheck={false}
          className="min-w-0 flex-1"
          aria-describedby={description ? `${id}-description` : undefined}
          onFocus={(event) => event.currentTarget.select()}
        />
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
