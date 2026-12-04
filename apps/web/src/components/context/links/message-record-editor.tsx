import { useState } from "react";

import type { MessageRecordDraft } from "@/api/context/crm-from-message-input";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { RecordEditor } from "@/components/records/changes/record-editor";
import { singularLabels, type CrmKind } from "@/components/records/record-kinds";

export function MessageRecordEditor({
  kind,
  defaultCurrency,
  pending,
  error,
  onConfirm,
  onClose,
  onRestoreFocus,
}: {
  kind: CrmKind;
  defaultCurrency?: string | null;
  pending: boolean;
  error: Error | null;
  onConfirm: (draft: MessageRecordDraft) => void;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const [draft, setDraft] = useState<MessageRecordDraft | null>(null);
  const singular = singularLabels[kind];
  if (draft)
    return (
      <ConfirmDialog
        title={`Create ${singular} from this message?`}
        description="The fields you entered become visible to this record’s readers. They can remain visible after the message is restricted or deleted. The private message stays separately restricted. Creating the record saves a source reference; removing a discussion association does not remove that provenance."
        confirmLabel={`Create ${singular} and save source`}
        pending={pending}
        error={error}
        errorDescription="Couldn’t create this record from the message. Check your access and try again."
        onConfirm={() => onConfirm(draft)}
        onClose={onClose}
        onRestoreFocus={onRestoreFocus}
      />
    );
  return (
    <RecordEditor
      kind={kind}
      defaultCurrency={defaultCurrency}
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={(write) => {
        if (
          write.action === "createCompany" ||
          write.action === "createContact" ||
          write.action === "createDeal"
        )
          setDraft(write);
      }}
    />
  );
}
