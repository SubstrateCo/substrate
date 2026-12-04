import { fileNameFormSchema } from "@substrate/contracts/files/forms";
import type { LibraryRecord } from "@substrate/contracts/files/library";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { RecordPicker } from "@/components/records/record-picker";

export function FileNameDialog({
  record,
  pending,
  error,
  onSave,
  onClose,
}: {
  record?: LibraryRecord;
  pending: boolean;
  error: Error | null;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const form = useForm({
    defaultValues: { name: record?.name ?? "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: fileNameFormSchema },
    onSubmit: ({ value }) => onSave(fileNameFormSchema.parse(value).name).catch(() => {}),
  });
  const empty = useSelector(form.store, (state) => !state.values.name.trim());
  return (
    <FormDialog
      title={record ? "Rename" : "New folder"}
      saveLabel={record ? "Save" : "Create folder"}
      description={null}
      pending={pending}
      error={error}
      disabled={empty}
      onClose={onClose}
      onSubmit={() => form.handleSubmit()}
    >
      <form.Field name="name">
        {(field) => (
          <FormTextField field={field} id="file-name" label="Name" autoFocus maxLength={255} />
        )}
      </form.Field>
    </FormDialog>
  );
}
export function FileMoveDialog({
  record,
  pending,
  error,
  onSave,
  onClose,
}: {
  record: LibraryRecord;
  pending: boolean;
  error: Error | null;
  onSave: (parentFolderId: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const form = useForm({
    defaultValues: { folder: "" },
    onSubmit: ({ value }) => onSave(value.folder || null).catch(() => {}),
  });
  return (
    <FormDialog
      title={`Move ${record.name}`}
      saveLabel="Move item"
      description="Choose a destination, or leave it empty for My files. This item and its contents will use the destination’s access. Moving to the root makes it private to you."
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => form.handleSubmit()}
    >
      <form.Field name="folder">
        {(field) => (
          <RecordPicker
            kinds={["file_folder"]}
            label="Destination folder"
            editable
            excludeIds={[record.entityId]}
            value={field.state.value}
            onChange={field.handleChange}
          />
        )}
      </form.Field>
    </FormDialog>
  );
}
