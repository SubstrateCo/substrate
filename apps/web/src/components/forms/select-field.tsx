import { useId, type ReactNode } from "react";

import { OptionSelect } from "./option-select";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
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
  errors = [],
  disabled,
  onBlur,
}: {
  label: string;
  /** Keeps the label for assistive tech only, when a row title beside the control shows it. */
  hideLabel?: boolean;
  value: T;
  onChange: (value: T) => void;
  options: Option<NoInfer<T>>[];
  errors?: ({ message?: string } | undefined)[];
  disabled?: boolean;
  onBlur?: () => void;
}) {
  const id = useId();
  const invalid = errors.length > 0;
  const describedBy = invalid ? `${id}-error` : undefined;
  const known = options.some((option) => option.value === value);
  return (
    <div className="min-w-0">
      <Field data-invalid={invalid}>
        {hideLabel ? (
          <div className="sr-only">
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
          </div>
        ) : (
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
        )}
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
            children: <SelectValue className="min-w-0" />,
          }}
          content={{
            position: "popper",
            align: "start",
            className: "w-(--radix-select-trigger-width) max-w-dvw",
          }}
          itemClassName="wrap-anywhere whitespace-normal"
        />
        {invalid && <FieldError id={`${id}-error`} errors={errors} />}
      </Field>
    </div>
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
      {hideLabel ? (
        <div className="sr-only">
          <FieldLabel>{label}</FieldLabel>
        </div>
      ) : (
        <FieldLabel>{label}</FieldLabel>
      )}
      <Skeleton className="h-8 w-full" />
    </Field>
  );
}
