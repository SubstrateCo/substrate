import type { RecordReference } from "@substrate/contracts/tables/input";

import { useState } from "react";

import { referenceLabel } from "./grid/cell-value";
import { RecordTags } from "./grid/record-cell";
import type { DataRow } from "./types";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { NativeField } from "@/components/forms/native-form";
import { Button } from "@/components/ui/button";
import { Pencil } from "lucide-react";

export function ReferenceNotes({
  references,
  row,
  schemaVersion,
  canEdit,
  pending,
  error,
  onSave,
  onStartEdit,
}: {
  references: RecordReference[];
  row: DataRow;
  schemaVersion: number;
  canEdit: boolean;
  pending: boolean;
  error: Error | null;
  onSave: (version: number, schemaVersion: number, entityId: string, note: string) => Promise<void>;
  onStartEdit: () => void;
}) {
  const [draft, setDraft] = useState<{
    reference: RecordReference;
    note: string;
    version: number;
    schemaVersion: number;
  }>();
  const stale = draft && (draft.version !== row.version || draft.schemaVersion !== schemaVersion);
  return (
    <div className="grid min-w-0 gap-2">
      {!references.length && <span>Not set</span>}
      {references.map((reference) => (
        <div key={reference.entityId} className="grid min-w-0 gap-1">
          <div className="flex min-w-0 items-center gap-2">
            <RecordTags references={[reference]} linked />
            {canEdit && reference.title !== null && (
              <IconAction
                size="icon-xs"
                label={`Edit note for ${referenceLabel(reference)}`}
                onClick={() => {
                  onStartEdit();
                  setDraft({
                    reference,
                    note: reference.note ?? "",
                    version: row.version,
                    schemaVersion,
                  });
                }}
              >
                <Pencil aria-hidden="true" />
              </IconAction>
            )}
          </div>
          {reference.title !== null && reference.note && (
            <p className="text-sm whitespace-pre-wrap text-muted-foreground">{reference.note}</p>
          )}
        </div>
      ))}
      {draft && canEdit && (
        <FormDialog
          title="Reference note"
          description={referenceLabel(draft.reference)}
          saveLabel="Save"
          nativeValidation
          pending={pending}
          disabled={Boolean(stale)}
          error={error}
          onClose={() => setDraft(undefined)}
          onSubmit={async () => {
            if (stale) return;
            try {
              await onSave(
                draft.version,
                draft.schemaVersion,
                draft.reference.entityId,
                draft.note,
              );
              setDraft(undefined);
            } catch {}
          }}
        >
          <div className="grid gap-4">
            <NativeField
              id="reference-note"
              label="Note"
              multiline
              autoFocus
              value={draft.note}
              onChange={(event) => setDraft({ ...draft, note: event.target.value })}
            />
            {stale && (
              <>
                <p role="alert" className="text-sm text-muted-foreground">
                  This row changed. Your draft has not been saved.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const latest = references.find(
                      (reference) => reference.entityId === draft.reference.entityId,
                    );
                    onStartEdit();
                    setDraft(
                      latest?.title != null
                        ? {
                            reference: latest,
                            note: latest.note ?? "",
                            version: row.version,
                            schemaVersion,
                          }
                        : undefined,
                    );
                  }}
                >
                  Discard draft and load latest
                </Button>
              </>
            )}
          </div>
        </FormDialog>
      )}
    </div>
  );
}
