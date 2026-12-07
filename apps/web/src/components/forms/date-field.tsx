import { formatShortDate, parseDateOnly } from "@substrate/contracts/format/date";

import { useId, type ReactNode } from "react";

import { RecordDatePicker } from "@/components/records/properties/date-picker";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { ChevronDown } from "lucide-react";

export function DateField({
  id: providedId,
  label,
  name,
  value,
  onChange,
  description,
  errors = [],
  onBlur,
}: {
  id?: string;
  label: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  description?: ReactNode;
  errors?: ({ message?: string } | undefined)[];
  onBlur?: () => void;
}) {
  const generatedId = useId();
  const id = providedId ?? generatedId;
  const invalid = errors.length > 0;
  const hint = invalid ? undefined : description;
  let describedBy: string | undefined;
  if (invalid) describedBy = `${id}-error`;
  else if (hint) describedBy = `${id}-description`;
  return (
    <Field className="min-w-0" data-invalid={invalid}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <RecordDatePicker
        value={value || null}
        onChange={(next) => {
          onChange(next ?? "");
          onBlur?.();
        }}
      >
        <Button
          id={id}
          type="button"
          variant="field"
          onBlur={onBlur}
          aria-invalid={invalid}
          aria-describedby={describedBy}
        >
          <span>{value ? formatShortDate(parseDateOnly(value) ?? value) : "Choose a date"}</span>
          <ChevronDown
            aria-hidden="true"
            data-icon="inline-end"
            className="text-muted-foreground"
          />
        </Button>
      </RecordDatePicker>
      {name && <input type="hidden" name={name} value={value} />}
      {invalid && <FieldError id={`${id}-error`} errors={errors} />}
      {hint && <FieldDescription id={`${id}-description`}>{hint}</FieldDescription>}
    </Field>
  );
}
