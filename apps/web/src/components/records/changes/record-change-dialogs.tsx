import type { CrmKind } from "../record-kinds";
import type { RecordChangeDialog } from "./record-change-dialog";
import { RecordEditor, type RecordDraft } from "./record-editor";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useRecordMutation, type RecordWrite } from "@/queries/records/mutations";

export function RecordChangeDialogs({
  dialog,
  kind,
  entityId,
  name,
  archived,
  record,
  onClose,
}: {
  dialog: RecordChangeDialog;
  kind: CrmKind;
  entityId: string;
  name: string;
  archived: boolean;
  record: RecordDraft;
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const { mutate, isPending, error } = useRecordMutation(organizationId, kind);
  const shared = { pending: isPending, error, onClose };
  const submit = (write: RecordWrite) => mutate(write, { onSuccess: onClose });
  if (dialog === "edit")
    return <RecordEditor kind={kind} record={record} {...shared} onSubmit={submit} />;
  return (
    <ConfirmDialog
      {...shared}
      title={`${archived ? "Restore" : "Archive"} ${name}?`}
      description={
        archived
          ? "This record will appear in active lists and customer pickers again. Its access does not change."
          : "Hide this record from active lists and new customer links. History stays available. Related contacts, deals, and tasks are not archived or completed."
      }
      confirmLabel={archived ? "Restore record" : "Archive record"}
      errorDescription="Couldn’t change this record’s archive state. Try again."
      onConfirm={() => submit({ action: "archive", organizationId, entityId, archived: !archived })}
    />
  );
}
