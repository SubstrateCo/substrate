import type { ComponentProps, ReactNode } from "react";

import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { changeField } from "@/lib/forms/change-field";

type TextFieldApi = {
  state: {
    value: string;
    meta: { isValid: boolean; errors: Array<{ message?: string } | undefined> };
  };
  handleBlur: () => void;
  handleChange: (value: string) => void;
  validate: (cause: "blur") => void;
};

type ControlProps = Omit<
  ComponentProps<typeof Input> & ComponentProps<typeof Textarea>,
  "id" | "value" | "onChange" | "onBlur" | "aria-invalid" | "aria-describedby"
>;

export function FormTextField({
  field,
  id,
  label,
  description,
  multiline = false,
  hideLabel = false,
  fieldClassName,
  ...props
}: ControlProps & {
  field: TextFieldApi;
  id: string;
  label: ReactNode;
  description?: ReactNode;
  multiline?: boolean;
  /** The label names the field for screen readers only, as beside a `SettingsDetail` title. */
  hideLabel?: boolean;
  fieldClassName?: string;
}) {
  const invalid = !field.state.meta.isValid;
  const hint = invalid ? undefined : description;
  const describedBy = [hint && `${id}-description`, invalid && `${id}-error`]
    .filter(Boolean)
    .join(" ");
  const control = {
    ...props,
    id,
    value: field.state.value,
    onBlur: field.handleBlur,
    "aria-invalid": invalid,
    "aria-describedby": describedBy || undefined,
  };
  const onChange = (value: string) => changeField(field, value);
  return (
    <Field data-invalid={invalid} className={fieldClassName}>
      {hideLabel ? (
        <FieldLabel htmlFor={id} className="sr-only">
          {label}
        </FieldLabel>
      ) : (
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
      )}
      {multiline ? (
        <Textarea {...control} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <Input {...control} onChange={(event) => onChange(event.target.value)} />
      )}
      {invalid && <FieldError id={`${id}-error`} errors={field.state.meta.errors} />}
      {hint && <FieldDescription id={`${id}-description`}>{hint}</FieldDescription>}
    </Field>
  );
}
