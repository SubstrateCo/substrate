import { tableFormSchema } from "@substrate/contracts/tables/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";

export function CreateTableDialog({
  pending,
  error,
  onCreate,
  onClose,
}: {
  pending: boolean;
  error: Error | null;
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const form = useForm({
    defaultValues: { name: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: tableFormSchema },
    onSubmit: ({ value }) => onCreate(value.name),
  });
  return (
    <form.Subscribe selector={(state) => !state.values.name.trim()}>
      {(blank) => (
        <FormDialog
          title="New table"
          description="Create a blank table. A row name or title column is never required."
          saveLabel="Create table"
          pending={pending}
          error={error}
          disabled={blank}
          onClose={onClose}
          onSubmit={() => form.handleSubmit()}
        >
          <form.Field name="name">
            {(field) => (
              <FormTextField
                field={field}
                id="table-name"
                label="Table name"
                autoFocus
                maxLength={200}
              />
            )}
          </form.Field>
        </FormDialog>
      )}
    </form.Subscribe>
  );
}
