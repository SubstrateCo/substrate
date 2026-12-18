import type { ComponentProps, ReactNode } from "react";

import { LabeledField } from "./labeled-field";
import type { Field } from "@/components/ui/field";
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
> &
  ({ multiline: true } | { multiline?: false });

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
  const onChange = (value: string) => changeField(field, value);
  return (
    <LabeledField
      id={id}
      label={label}
      hideLabel={hideLabel}
      description={description}
      invalid={!field.state.meta.isValid}
      errors={field.state.meta.errors}
      layout={fieldLayout}
      renderControl={({ id: controlId, invalid, describedBy }) => {
        const control = {
          ...props,
          id: controlId,
          value: field.state.value,
          onBlur: field.handleBlur,
          "aria-invalid": invalid,
          "aria-describedby": describedBy,
        };
        return multiline ? (
          <Textarea {...control} onChange={(event) => onChange(event.target.value)} />
        ) : (
          <Input {...control} onChange={(event) => onChange(event.target.value)} />
        );
      }}
    />
  );
}
