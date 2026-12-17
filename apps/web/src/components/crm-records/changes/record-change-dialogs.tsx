import type { EditorRecord } from "./editor-records";
import type { RecordChangeDialog } from "./record-change-dialog";
import { RecordEditor } from "./record-editor";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useArchiveRecord } from "@/queries/records/archive";

export function RecordChangeDialogs({
  dialog,
  entityId,
  name,
  archived,
  onClose,
  ...editor
}: {
  dialog: RecordChangeDialog;
  entityId: string;
  name: string;
  archived: boolean;
  onClose: () => void;
} & EditorRecord) {
  const { organizationId } = useWorkspaceScope();
  const { mutate, isPending, error } = useArchiveRecord(organizationId, editor.kind);
  const shared = { pending: isPending, error, onClose };
  if (dialog === "edit") return <RecordEditor {...editor} onClose={onClose} />;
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
      onConfirm={() => mutate({ entityId, archived: !archived }, { onSuccess: onClose })}
    />
  );
}
