import { useState } from "react";

import { FormDialog } from "@/components/feedback/form-dialog";
import { formText } from "@/components/forms/form-text";
import { NativeField } from "@/components/forms/native-form";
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
  const [companyId, setCompanyId] = useState("");
  return (
    <FormDialog
      title="Link company"
      description="Linking does not change access or move interaction history."
      saveLabel="Link company"
      nativeValidation
      disabled={!companyId}
      pending={mutation.isPending}
      error={mutation.error}
      errorDescription="Couldn’t link this company. Check that neither record is archived."
      onClose={onClose}
      onSubmit={(form) => {
        if (companyId)
          mutation.mutate(
            {
              action: "setAffiliation",
              organizationId,
              contactEntityId,
              companyEntityId: companyId,
              title: formText(form, "title"),
              isPrimary: false,
            },
            { onSuccess: onClose },
          );
      }}
    >
      <RecordPicker kinds={["company"]} label="Company" value={companyId} onChange={setCompanyId} />
      <NativeField id="affiliation-title" name="title" label="Role or title" maxLength={300} />
    </FormDialog>
  );
}
