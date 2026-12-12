import { useContext } from "react";

import { usePrefetchReferences } from "../../context/references/reference-search";
import { AttachFilesButton, ComposerDraftStrip } from "@/components/attachments/attachment-picker";
import { FileDropZone } from "@/components/attachments/file-drop-zone";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import {
  composerDraftKey,
  ComposerSendRequests,
} from "@/components/messaging/composer/composer-draft-context";
import { Composer as ComposerView } from "@/components/messaging/composer/composer-view";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useAttachmentUploads } from "@/queries/files/use-attachment-uploads";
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
  const uploads = useAttachmentUploads();
  const prefetchReferences = usePrefetchReferences(conversationId);
  const requests = useContext(ComposerSendRequests);
  if (!requests) throw new Error("Composer requires ComposerDraftProvider");
  const draftKey = composerDraftKey(organizationId, conversationId, threadId);
  const send = useSendMessage(organizationId, conversationId, threadId, () => uploads.clear());
  return (
    <div className="shrink-0" onKeyDownCapture={prefetchReferences}>
      <FileDropZone
        label="Message attachments"
        disabled={send.isPending}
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
            <AttachFilesButton iconOnly disabled={send.isPending} onFiles={uploads.add} />
          }
          attachmentDrafts={<ComposerDraftStrip uploads={uploads} disabled={send.isPending} />}
          onPasteFiles={uploads.add}
          pending={send.isPending}
          error={send.error}
          onSend={(body, onSuccess) => {
            const fingerprint = JSON.stringify([body, uploads.fileIds, replyToMessageId]);
            let request = requests.get(draftKey);
            if (!request || request.body !== fingerprint) {
              request = { id: crypto.randomUUID(), body: fingerprint };
              requests.set(draftKey, request);
            }
            const requestId = request.id;
            // Not `mutate` callbacks: they skip an unmounted composer, and switching conversations
            // while this sends must still clear the sent draft, which outlives this component.
            void send
              .mutateAsync({
                body,
                attachmentFileIds: uploads.fileIds,
                requestId,
                replyToMessageId,
              })
              .then(() => {
                if (requests.get(draftKey)?.id === requestId) requests.delete(draftKey);
                if (replyToMessageId) onReplySent?.(replyToMessageId);
                onSuccess();
              })
              .catch(() => {});
          }}
        />
      </FileDropZone>
    </div>
  );
}
