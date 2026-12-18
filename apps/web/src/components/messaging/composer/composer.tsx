import { useRef, useState } from "react";

import { sendSavedDraft } from "./send-saved-draft";
import { AttachFilesButton, AttachmentDraftList } from "@/components/attachments/attachment-picker";
import { FileDropZone } from "@/components/attachments/file-drop-zone";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import {
  composerDraftKey,
  useComposerDrafts,
} from "@/components/messaging/composer/composer-draft-context";
import { Composer as ComposerView } from "@/components/messaging/composer/composer-view";
import { usePrefetchReferences } from "@/components/references/reference-search";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useAttachmentUploads, useUploadLimit } from "@/queries/files/use-attachment-uploads";
import { useSendMessage } from "@/queries/messaging/messages/messages";

type ComposerProps = {
  conversationId: string;
  threadId?: string;
  label: string;
  replyToMessageId?: string;
  onReplySent?: (id: string) => void;
};

export function Composer(props: ComposerProps) {
  const { organizationId } = useWorkspaceScope();
  return (
    <DestinationComposer
      key={`${organizationId}:${props.conversationId}:${props.threadId ?? ""}`}
      {...props}
    />
  );
}

function DestinationComposer({
  conversationId,
  threadId,
  label,
  replyToMessageId,
  onReplySent,
}: ComposerProps) {
  const { organizationId } = useWorkspaceScope();
  const uploads = useAttachmentUploads(useUploadLimit(organizationId));
  const prefetchReferences = usePrefetchReferences(conversationId);
  const { requests, persist } = useComposerDrafts();
  if (!requests || !persist) throw new Error("Composer requires ComposerDraftProvider");
  const draftKey = composerDraftKey(organizationId, conversationId, threadId);
  const send = useSendMessage(organizationId, conversationId, threadId, () => uploads.clear());
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftError, setDraftError] = useState<Error | null>(null);
  const submitting = useRef(false);
  const pending = send.isPending || savingDraft;
  return (
    <div className="shrink-0" onKeyDownCapture={prefetchReferences}>
      <FileDropZone
        label="Message attachments"
        disabled={pending}
        onFiles={uploads.add}
        className="relative z-10"
      >
        <UnsavedChangesGuard
          dirty={uploads.items.length > 0}
          name="Message attachments"
          description="Your selected files haven’t been sent."
        />
        <ComposerView
          dictation
          draftKey={draftKey}
          conversationId={conversationId}
          label={label}
          hasAttachments={uploads.items.length > 0}
          attachmentsReady={!uploads.items.length || uploads.ready}
          attachmentControls={
            <AttachFilesButton iconOnly disabled={pending} onFiles={uploads.add} />
          }
          attachmentDrafts={<AttachmentDraftList uploads={uploads} disabled={pending} compact />}
          onPasteFiles={uploads.add}
          pending={pending}
          error={draftError ?? send.error}
          onSend={(body, onSuccess) => {
            if (submitting.current) return;
            submitting.current = true;
            setSavingDraft(true);
            setDraftError(null);
            // Not `mutate` callbacks: they skip an unmounted composer, and switching conversations
            // while this sends must still clear the sent draft, which outlives this component.
            void sendSavedDraft({
              draftKey,
              body,
              replyToMessageId,
              attachmentFileIds: uploads.fileIds,
              requests,
              persist,
              send: async (input) => {
                await send.mutateAsync(input);
              },
              onSuccess: () => {
                if (replyToMessageId) onReplySent?.(replyToMessageId);
                onSuccess();
              },
            })
              .catch((error: Error) => {
                setDraftError(error);
              })
              .finally(() => {
                submitting.current = false;
                setSavingDraft(false);
              });
          }}
        />
      </FileDropZone>
    </div>
  );
}
