import type { ContextEntityType } from "@substrate/contracts/context/input";

import type { ReactNode } from "react";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { RecordPicker, type RecordChoice } from "@/components/records/record-picker";

export function LinkMessageWork({
  kinds,
  selected,
  linkedIds,
  pending,
  error,
  onSelection,
  onLink,
  onClose,
  onRestoreFocus,
  createActions,
}: {
  kinds: readonly ContextEntityType[];
  selected: RecordChoice[];
  linkedIds: readonly string[];
  pending: boolean;
  error: Error | null;
  onSelection: (records: RecordChoice[]) => void;
  onLink: (records: RecordChoice[]) => void;
  onClose: () => void;
  onRestoreFocus?: () => void;
  createActions?: ReactNode;
}) {
  return (
    <FormDialog
      title="Link existing records"
      description="Choose records to attach to this message. Linking does not share either side or publish the message to record readers."
      saveLabel={selected.length > 1 ? `Link ${selected.length} items` : "Link item"}
      pending={pending}
      disabled={!selected.length}
      error={error}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => onLink(selected)}
    >
      <RecordPicker
        label="Records"
        kinds={kinds}
        multiple
        editable
        value={selected}
        onChange={onSelection}
        excludeIds={linkedIds}
        disabled={pending}
      >
        {createActions}
      </RecordPicker>
    </FormDialog>
  );
}
