import {
  MAX_ATTACHMENTS,
  type Attachment,
  type RecordAttachmentTarget,
} from "@substrate/contracts/files/attachments";
import { recordTypes, type AttachmentType } from "@substrate/contracts/records";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { useRef } from "react";

import { AttachmentList } from "./attachment-list";
import { AttachFilesButton, AttachmentDraftList } from "./attachment-picker";
import { FileDropZone } from "./file-drop-zone";
import { isAccessFailure } from "@/api/access-failure";
import {
  getRecordAttachmentTextPreview,
  recordAttachmentPlaybackUrl,
  recordAttachmentUrl,
} from "@/api/files/attachments";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { AttachSavedFile } from "@/components/files/attach-saved-file";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { SettingsNote } from "@/components/layout/settings";
import { PanelSection } from "@/components/records/panel/panel-section";
import { usePanelFileDrop } from "@/components/records/panel/record-panel-context";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { listPhase } from "@/lib/resource-state";
import { useRecordAttachmentMutations } from "@/queries/attachments/mutations";
import { recordAttachmentsOptions } from "@/queries/files/attachments";
import { useAttachmentUploads, useUploadLimit } from "@/queries/files/use-attachment-uploads";
import { Trash2 } from "lucide-react";

function useRecordAttachments(target: RecordAttachmentTarget, visible: boolean, canEdit: boolean) {
  const query = useQuery({
    ...recordAttachmentsOptions(target),
    enabled: visible,
    retryOnMount: false,
  });
  const uploads = useAttachmentUploads(
    useUploadLimit(target.organizationId),
    query.data?.length ?? 0,
  );
  const { add, remove } = useRecordAttachmentMutations(target);
  const canAttach = canEdit && query.isSuccess;
  const canPick = canAttach && !add.isPending;
  const hasDrafts = uploads.items.length > 0;
  const empty = query.isSuccess && !query.data.length && !hasDrafts && !add.error;
  usePanelFileDrop(empty && canPick ? uploads.add : null);
  return { query, uploads, add, remove, canAttach, canPick, hasDrafts, empty };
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
  const removing = useStateDialog<Pick<Attachment, "id" | "filename">>(heading);
  const selected = removing.value;
  const { query, uploads, add, remove, canAttach, canPick, hasDrafts, empty } =
    useRecordAttachments(target, visible, canEdit);

  return (
    <>
      <UnsavedChangesGuard
        dirty={hasDrafts}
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
          selected && (
            <ConfirmDialog
              onClose={removing.close}
              onRestoreFocus={removing.restoreFocus}
              destructive
              title={`Remove ${selected.filename}?`}
              description={`This removes the file from this ${noun}.`}
              confirmLabel="Remove attachment"
              pending={remove.isPending}
              error={remove.error}
              errorDescription="Couldn’t remove this attachment. Try again."
              onConfirm={() => remove.mutate(selected.id, { onSuccess: removing.close })}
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
            <SavedAttachments
              query={query}
              target={target}
              canEdit={canEdit}
              hasDrafts={hasDrafts}
              limitLabel={uploads.limitLabel}
              onRemove={removing.open}
              removePending={remove.isPending}
            />
            <AttachmentDraftList uploads={uploads} disabled={add.isPending} />
            {hasDrafts && (
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={add.isPending}
                  onClick={() => uploads.clear()}
                >
                  Cancel
                </Button>
                <PendingButton
                  size="sm"
                  pending={add.isPending}
                  disabled={!canAttach || !uploads.ready}
                  onClick={() => add.mutate(uploads.fileIds, { onSuccess: () => uploads.clear() })}
                >
                  {`Attach files to ${noun}`}
                </PendingButton>
              </div>
            )}
            <FormMessage
              error={add.error}
              errorDescription="Couldn’t attach these files. Your selection is still here. Try again."
            />
          </div>
        </FileDropZone>
      </PanelSection>
    </>
  );
}

function SavedAttachments({
  query,
  target,
  canEdit,
  hasDrafts,
  limitLabel,
  onRemove,
  removePending,
}: {
  query: UseQueryResult<Attachment[]>;
  target: RecordAttachmentTarget;
  canEdit: boolean;
  hasDrafts: boolean;
  limitLabel: string;
  onRemove: (attachment: Attachment, launcher: Element) => void;
  removePending: boolean;
}) {
  const accessFailure = isAccessFailure(query.error);
  const emptyNotice = !canEdit ? (
    <ContentNotice variant="inline" title="No attachments" />
  ) : (
    !hasDrafts && (
      <SettingsNote>
        {`Drop files here, or choose Attach files. Up to ${MAX_ATTACHMENTS} files, ${limitLabel} each.`}
      </SettingsNote>
    )
  );
  return (
    <ListBody
      phase={listPhase({ items: query.data, loading: query.isPending, error: query.error })}
      loading={<LoadingState label="Loading attachments" variant="compact" rows={1} />}
      error={
        <ErrorState
          variant="inline"
          title="Couldn’t load attachments"
          description={
            accessFailure
              ? "These attachments are no longer available."
              : "Check your connection and try again."
          }
          onRetry={accessFailure || query.isFetching ? undefined : () => void query.refetch()}
        />
      }
      empty={emptyNotice}
    >
      {(attachments) => (
        <AttachmentList
          attachments={attachments}
          href={(a) => recordAttachmentUrl(target, a.id)}
          playbackHref={(a) => recordAttachmentPlaybackUrl(target, a.id)}
          loadTextPreview={(a, signal) => getRecordAttachmentTextPreview(target, a.id, signal)}
          renderActions={
            canEdit
              ? (a) => (
                  <RowActions label={`Actions for ${a.filename}`}>
                    <RowAction
                      label={`Remove ${a.filename}`}
                      destructive
                      disabled={removePending}
                      onClick={(event) => onRemove(a, event.currentTarget)}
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
  );
}
