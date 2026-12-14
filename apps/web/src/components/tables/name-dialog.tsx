import type { tableFormSchema } from "@substrate/contracts/tables/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import type { ComponentProps } from "react";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";

/** A form dialog that asks for one name, as when creating a table or saving a view. */
export function NameDialog({
  field: input,
  schema,
  name = "",
  requireName = false,
  onSave,
  ...dialog
}: Pick<
  ComponentProps<typeof FormDialog>,
  "title" | "description" | "saveLabel" | "pending" | "error" | "onClose"
> & {
  field: { id: string; label: string; maxLength: number; autoFocus?: boolean };
  schema: typeof tableFormSchema;
  /** The current name, or empty for a new one. */
  name?: string;
  /** Disables saving while the name is blank. */
  requireName?: boolean;
  onSave: (name: string) => Promise<void> | void;
}) {
  const form = useForm({
    defaultValues: { name },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => onSave(value.name),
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
