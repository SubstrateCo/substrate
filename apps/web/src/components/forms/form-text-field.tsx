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
  | "id"
  | "value"
  | "onChange"
  | "onBlur"
  | "aria-invalid"
  | "aria-describedby"
  | "className"
  | "style"
> &
  (
    | { multiline: true; className?: never; style?: never }
    | ({ multiline?: false } & Pick<ComponentProps<typeof Input>, "className" | "style">)
  );

export function FormTextField({
  field,
  id,
  label,
  hideLabel = false,
  description,
  multiline = false,
  fieldLayout,
  ...props
}: ControlProps & {
  field: TextFieldApi;
  id: string;
  label: ReactNode;
  /** Keeps the label for assistive tech only, when a row title beside the control shows it. */
  hideLabel?: boolean;
  description?: ReactNode;
  fieldLayout?: ComponentProps<typeof Field>["layout"];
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
    <Field data-invalid={invalid} layout={fieldLayout}>
      {hideLabel ? (
        <div className="sr-only">
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
        </div>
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
