import { affiliationFormSchema } from "@substrate/contracts/contacts/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { RecordPicker } from "@/components/records/record-picker";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useRecordMutation } from "@/queries/records/mutations";

export function AffiliationEditor({
  contactEntityId,
  onClose,
}: {
  contactEntityId: string;
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useRecordMutation(organizationId, "contacts");
  const form = useForm({
    defaultValues: { companyId: "", title: "" },
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: { onDynamic: affiliationFormSchema },
    onSubmit: ({ value }) =>
      mutation.mutate(
        {
          action: "setAffiliation",
          organizationId,
          contactEntityId,
          companyEntityId: value.companyId,
          title: value.title.trim(),
          isPrimary: false,
        },
        { onSuccess: onClose },
      ),
  });
  return (
    <form.Subscribe selector={(state) => !state.values.companyId}>
      {(noCompany) => (
        <FormDialog
          title="Link company"
          description="Linking does not change access or move interaction history."
          saveLabel="Link company"
          disabled={noCompany}
          pending={mutation.isPending}
          error={mutation.error}
          errorDescription="Couldn’t link this company. Check that neither record is archived."
          onClose={onClose}
          onSubmit={() => void form.handleSubmit()}
        >
          <form.Field name="companyId">
            {(field) => (
              <RecordPicker
                kinds={["company"]}
                label="Company"
                value={field.state.value}
                onChange={(value) => field.handleChange(value)}
              />
            )}
          </form.Field>
          <form.Field name="title">
            {(field) => (
              <FormTextField
                field={field}
                id="affiliation-title"
                label="Role or title"
                maxLength={300}
              />
            )}
          </form.Field>
        </FormDialog>
      )}
    </form.Subscribe>
  );
}
