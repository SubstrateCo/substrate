import { MAX_ATTACHMENTS } from "@substrate/contracts/files/attachments";
import { recordTypes, type AttachmentType } from "@substrate/contracts/records";

import { useQuery } from "@tanstack/react-query";

import { useRef } from "react";

import { AttachmentList } from "./attachment-list";
import { AttachFilesButton, AttachmentDraftList } from "./attachment-picker";
import { FileDropZone } from "./file-drop-zone";
import {
  recordAttachmentUrl,
  recordAttachmentPlaybackUrl,
  getRecordAttachmentTextPreview,
} from "@/api/files/attachments";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ListBody } from "@/components/feedback/list-body";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { AttachSavedFile } from "@/components/files/attach-saved-file";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { SettingsNote } from "@/components/layout/settings-section";
import { PanelSection } from "@/components/records/panel/panel-section";
import { usePanelFileDrop } from "@/components/records/panel/record-panel-context";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { listPhase } from "@/lib/resource-state";
import { useRecordAttachmentMutations } from "@/queries/attachments/mutations";
import { recordAttachmentsOptions } from "@/queries/files/attachments";
import {
  useAttachmentUploads,
  useUploadLimit,
  type AttachmentUploads,
} from "@/queries/files/use-attachment-uploads";
import { Trash2 } from "lucide-react";

function AttachmentDrafts({
  noun,
  uploads,
  canAttach,
  pending,
  error,
  onAttach,
}: {
  noun: string;
  uploads: AttachmentUploads;
  canAttach: boolean;
  pending: boolean;
  error: Error | null;
  onAttach: () => void;
}) {
  return (
    <>
      <AttachmentDraftList uploads={uploads} disabled={pending} />
      {!!uploads.items.length && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="sm" disabled={pending} onClick={() => uploads.clear()}>
            Cancel
          </Button>
          <PendingButton
            size="sm"
            pending={pending}
            disabled={!canAttach || !uploads.ready}
            onClick={onAttach}
          >
            {`Attach files to ${noun}`}
          </PendingButton>
        </div>
      )}
      <FormMessage
        error={error}
        errorDescription="Couldn’t attach these files. Your selection is still here. Try again."
      />
    </>
  );
}

function AttachmentEmptyState({
  canEdit,
  uploads,
}: {
  canEdit: boolean;
  uploads: AttachmentUploads;
}) {
  if (!canEdit) return <ContentNotice variant="inline" title="No attachments" />;
  if (uploads.items.length) return null;
  return (
    <SettingsNote>
      {`Drop files here, or choose Attach files. Up to ${MAX_ATTACHMENTS} files, ${uploads.limitLabel} each.`}
    </SettingsNote>
  );
}

/** The files attached to a record. People who can edit the record attach and remove them. */
export function RecordAttachments({
  entityType,
  entityId,
  canEdit,
  visible = true,
}: {
  entityType: AttachmentType;
  entityId: string;
  canEdit: boolean;
  visible?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const target = { organizationId, entityId };
  const label = recordTypes[entityType].label;
  const noun = label.toLowerCase();
  const heading = useRef<HTMLSpanElement>(null);
  const query = useQuery({
    ...recordAttachmentsOptions(target),
    enabled: visible,
    // Record containers settle the first attempt before mounting this section.
    retryOnMount: false,
  });
  const uploads = useAttachmentUploads(useUploadLimit(organizationId), query.data?.length ?? 0);
  const removing = useStateDialog<{ id: string; filename: string }>(heading);
  const { add, remove } = useRecordAttachmentMutations(target);
  const canAttach = canEdit && query.isSuccess;
  const canPick = canAttach && !add.isPending;
  // With no files and no selection, a record panel leaves the section out and offers its actions.
  const empty = query.isSuccess && !query.data.length && !uploads.items.length && !add.error;
  usePanelFileDrop(empty && canPick ? uploads.add : null);
  const loadError = (
    <FormMessage
      error={query.error}
      errorDescription={`Couldn’t load attachments. Reopen the ${noun} to try again.`}
    />
  );
  return (
    <>
      <UnsavedChangesGuard
        dirty={uploads.items.length > 0}
        name={`${label} attachments`}
        description="Your selected files haven’t been attached."
      />
      <PanelSection
        id="attachments"
        empty={empty}
        add={
          canEdit && (
            <>
              <AttachFilesButton compact disabled={!canPick} onFiles={uploads.add} />
              <AttachSavedFile compact recordId={entityId} disabled={!canPick} />
            </>
          )
        }
        overlay={
          removing.value && (
            <ConfirmDialog
              onClose={removing.close}
              onRestoreFocus={removing.restoreFocus}
              destructive
              title={`Remove ${removing.value.filename}?`}
              description={`This removes the file from this ${noun}.`}
              confirmLabel="Remove attachment"
              pending={remove.isPending}
              error={remove.error}
              errorDescription="Couldn’t remove this attachment. Try again."
              onConfirm={() => {
                if (removing.value)
                  remove.mutate(removing.value.id, { onSuccess: () => removing.close() });
              }}
            />
          )
        }
        title={
          <span ref={heading} tabIndex={-1} className="rounded-sm outline-none">
            Attachments
          </span>
        }
        actions={
          canEdit && (
            <>
              <AttachSavedFile recordId={entityId} disabled={!canPick} />
              <AttachFilesButton iconOnly disabled={!canPick} onFiles={uploads.add} />
            </>
          )
        }
      >
        <FileDropZone label={`${label} attachments`} disabled={!canPick} onFiles={uploads.add}>
          <div className="grid min-w-0 gap-2">
            <ListBody
              phase={listPhase({ items: query.data, loading: query.isPending, error: query.error })}
              loading={<LoadingState label="Loading attachments" variant="compact" rows={1} />}
              error={loadError}
              empty={<AttachmentEmptyState canEdit={canEdit} uploads={uploads} />}
            >
              {(attachments) => (
                <AttachmentList
                  attachments={attachments}
                  href={(attachment) => recordAttachmentUrl(target, attachment.id)}
                  playbackHref={(attachment) => recordAttachmentPlaybackUrl(target, attachment.id)}
                  loadTextPreview={(attachment, signal) =>
                    getRecordAttachmentTextPreview(target, attachment.id, signal)
                  }
                  renderActions={
                    canEdit
                      ? (attachment) => (
                          <RowActions label={`Actions for ${attachment.filename}`}>
                            <RowAction
                              label={`Remove ${attachment.filename}`}
                              destructive
                              disabled={remove.isPending}
                              onClick={(event) => removing.open(attachment, event.currentTarget)}
                            >
                              <Trash2 />
                            </RowAction>
                          </RowActions>
                        )
                      : undefined
                  }
                />
              )}
            </ListBody>
            <AttachmentDrafts
              noun={noun}
              uploads={uploads}
              canAttach={canAttach}
              pending={add.isPending}
              error={add.error}
              onAttach={() => add.mutate(uploads.fileIds, { onSuccess: () => uploads.clear() })}
            />
          </div>
        </FileDropZone>
      </PanelSection>
    </>
  );
}
