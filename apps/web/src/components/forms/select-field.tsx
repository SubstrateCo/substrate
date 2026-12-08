import { useId, type ReactNode } from "react";

import { OptionSelect } from "./option-select";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

// Radix items cannot use "" as a value, so an empty choice ("None", "Not set") uses this one.
const empty = "__empty__";

type Option<T extends string> = { value: T; label: string; icon?: ReactNode };

export function SelectField<T extends string>({
  label,
  hideLabel = false,
  value,
  onChange,
  options,
  placeholder,
  description,
  errors = [],
  disabled,
  onBlur,
  className,
}: {
  label: string;
  /** Keeps the label for assistive tech only, when a row title beside the control shows it. */
  hideLabel?: boolean;
  value: T;
  onChange: (value: T) => void;
  options: Option<NoInfer<T>>[];
  placeholder?: string;
  description?: ReactNode;
  errors?: ({ message?: string } | undefined)[];
  disabled?: boolean;
  onBlur?: () => void;
  className?: string;
}) {
  const id = useId();
  const invalid = errors.length > 0;
  const hint = invalid ? undefined : description;
  let describedBy: string | undefined;
  if (invalid) describedBy = `${id}-error`;
  else if (hint) describedBy = `${id}-description`;
  const known = options.some((option) => option.value === value);
  return (
    <Field className={className ?? "min-w-0"} data-invalid={invalid}>
      <FieldLabel htmlFor={id} className={hideLabel ? "sr-only" : undefined}>
        {label}
      </FieldLabel>
      <OptionSelect
        value={known ? value || empty : ""}
        disabled={disabled}
        options={options.map((option) => ({ ...option, value: option.value || empty }))}
        onChange={(next) => {
          const option = options.find((candidate) => (candidate.value || empty) === next);
          if (option) onChange(option.value);
        }}
        trigger={{
          id,
          className: "w-full min-w-0",
          onBlur,
          "aria-invalid": invalid,
          "aria-describedby": describedBy,
          children: <SelectValue className="min-w-0" placeholder={placeholder} />,
        }}
        content={{
          position: "popper",
          align: "start",
          className: "w-(--radix-select-trigger-width) max-w-dvw",
        }}
        itemClassName="wrap-anywhere whitespace-normal"
      />
      {invalid && <FieldError id={`${id}-error`} errors={errors} />}
      {hint && <FieldDescription id={`${id}-description`}>{hint}</FieldDescription>}
    </Field>
  );
}

export function SelectFieldLoading({
  label,
  hideLabel = false,
}: {
  label: string;
  hideLabel?: boolean;
}) {
  return (
    <Field aria-hidden>
      <FieldLabel className={hideLabel ? "sr-only" : undefined}>{label}</FieldLabel>
      <Skeleton className="h-8 w-full" />
    </Field>
  );
}
