import { revalidateLogic, useForm } from "@tanstack/react-form";

import type { ComponentProps, ReactNode } from "react";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import type { z } from "zod";

/** A form dialog that asks for one name or text value, such as creating or renaming a record. */
export function NameDialog({
  field: input,
  schema,
  name = "",
  requireName = false,
  onSave,
  ...dialog
}: Pick<
  ComponentProps<typeof FormDialog>,
  "title" | "description" | "saveLabel" | "pending" | "error" | "onClose" | "onRestoreFocus"
> & {
  field: {
    id: string;
    label: string;
    maxLength?: number;
    autoFocus?: boolean;
    placeholder?: string;
    description?: ReactNode;
    type?: string;
    autoComplete?: string;
  };
  schema: z.ZodType<{ name: string }, { name: string }>;
  /** The current value, or empty for a new one. */
  name?: string;
  /** Disables saving while the value is blank. */
  requireName?: boolean;
  onSave: (name: string) => Promise<void> | void;
}) {
  const form = useForm({
    defaultValues: { name },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => {
      const parsed = schema.parse(value);
      return Promise.resolve(onSave(parsed.name)).catch(() => {});
    },
  });
  return (
    <form.Subscribe selector={(state) => !state.values.name.trim()}>
      {(blank) => (
        <FormDialog
          {...dialog}
          disabled={requireName && blank}
          onSubmit={() => form.handleSubmit()}
        >
          <form.Field name="name">
            {(field) => <FormTextField field={field} {...input} />}
          </form.Field>
        </FormDialog>
      )}
    </form.Subscribe>
  );
}
