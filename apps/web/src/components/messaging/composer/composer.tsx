import { MAX_ATTACHMENTS } from "@substrate/contracts/files/attachments";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import { sendSavedDraft } from "./send-saved-draft";
import { messageMaxLength } from "./use-composer-send";
import { captureVoiceDraft } from "./voice-draft";
import { AttachFilesButton, AttachmentDraftList } from "@/components/attachments/attachment-picker";
import { FileDropZone } from "@/components/attachments/file-drop-zone";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import {
  composerDraftKey,
  useComposerDrafts,
} from "@/components/messaging/composer/composer-draft-context";
import { Composer as ComposerView } from "@/components/messaging/composer/composer-view";
import { usePrefetchReferences } from "@/components/references/reference-search";
import { useVoiceRecording } from "@/components/voice/use-voice-recording";
import { VoiceRecordControl } from "@/components/voice/voice-record-control";
import { VoiceRecordingBar } from "@/components/voice/voice-recording-bar";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/media/use-media-query";
import { useMobilePwa } from "@/hooks/media/use-mobile-pwa";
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
  const { organizationId, userId } = useWorkspaceScope();
  return (
    <DestinationComposer
      key={`${userId}:${organizationId}:${props.conversationId}:${props.threadId ?? ""}`}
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
  const uploadLimit = useUploadLimit(organizationId);
  const uploads = useAttachmentUploads(uploadLimit);
  const prefetchReferences = usePrefetchReferences(conversationId, threadId);
  const { drafts, requests, persist } = useComposerDrafts();
  if (!drafts || !requests || !persist) throw new Error("Composer requires ComposerDraftProvider");
  const draftKey = composerDraftKey(organizationId, conversationId, threadId);
  const send = useSendMessage(organizationId, conversationId, threadId, () => uploads.clear());
  const [savingDraft, setSavingDraft] = useState(false);
  const [voiceSend, setVoiceSend] = useState<{
    file: File;
    replyToMessageId?: string;
    body: string;
    onSuccess: () => void;
  } | null>(null);
  const [draftError, setDraftError] = useState<Error | null>(null);
  const submitting = useRef(false);
  const mobilePwa = useMobilePwa();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const voice = useVoiceRecording({
    maxBytes: uploadLimit.bytes,
    mobilePwa,
    metering: mobilePwa && !reducedMotion,
    onRecorded: (file, intent) => {
      uploads.add([file]);
      if (intent === "send")
        setVoiceSend({ file, replyToMessageId, ...captureVoiceDraft(drafts, draftKey) });
    },
  });
  const recording = voice.phase !== "idle";
  const mobileRecording = recording && mobilePwa;
  const pending = send.isPending || savingDraft || !!voiceSend;
  const submitDraft = (body: string, onSuccess: () => void, replyId?: string) => {
    if (submitting.current) return;
    submitting.current = true;
    setSavingDraft(true);
    setDraftError(null);
    // Completion still belongs to this destination if its composer unmounts.
    void sendSavedDraft({
      draftKey,
      body,
      replyToMessageId: replyId,
      attachmentFileIds: uploads.fileIds,
      requests,
      persist,
      send: async (input) => {
        await send.mutateAsync(input);
      },
      onSuccess: () => {
        if (replyId) onReplySent?.(replyId);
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
  };
  const submitVoice = useEffectEvent((intent: NonNullable<typeof voiceSend>) =>
    submitDraft(intent.body, intent.onSuccess, intent.replyToMessageId),
  );
  const voiceItem = voiceSend && uploads.items.find((item) => item.file === voiceSend.file);
  const uploadFailed = uploads.items.some((item) => item.status === "failed");
  useEffect(() => {
    if (!voiceSend) return;
    if (!voiceItem || uploadFailed || uploads.error) {
      // oxlint-disable-next-line react/set-state-in-effect -- A failed upload ends the captured send intent and restores the retryable preview.
      setVoiceSend(null);
      return;
    }
    if (!uploads.ready) return;
    setVoiceSend(null);
    submitVoice(voiceSend);
  }, [voiceSend, voiceItem, uploadFailed, uploads.error, uploads.ready]);
  return (
    <div className="shrink-0" onKeyDownCapture={prefetchReferences}>
      <FileDropZone
        label="Message attachments"
        disabled={pending || recording}
        onFiles={uploads.add}
        className="relative z-10"
      >
        <UnsavedChangesGuard
          dirty={uploads.items.length > 0 || recording}
          name="Message attachments"
          description="Your selected files haven’t been sent."
        />
        <ComposerView
          draftKey={draftKey}
          conversationId={conversationId}
          threadId={threadId}
          label={label}
          hasAttachments={uploads.items.length > 0}
          attachmentsReady={!recording && (!uploads.items.length || uploads.ready)}
          recordingControls={
            mobileRecording ? (
              <VoiceRecordingBar
                recording={voice}
                canSend={
                  !pending &&
                  (drafts.get(draftKey)?.length ?? 0) <= messageMaxLength &&
                  !uploadFailed
                }
              />
            ) : undefined
          }
          attachmentControls={
            <>
              <AttachFilesButton iconOnly disabled={pending || recording} onFiles={uploads.add} />
              <VoiceRecordControl
                disabled={pending || uploads.items.length >= MAX_ATTACHMENTS}
                recording={voice}
              />
            </>
          }
          attachmentDrafts={<AttachmentDraftList uploads={uploads} disabled={pending} compact />}
          onPasteFiles={recording ? undefined : uploads.add}
          pending={pending}
          error={draftError ?? send.error}
          onSend={(body, onSuccess) => submitDraft(body, onSuccess, replyToMessageId)}
        />
      </FileDropZone>
    </div>
  );
}
