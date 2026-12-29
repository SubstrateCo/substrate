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
      organizationId={organizationId}
    />
  );
}

function useDestinationSend({
  organizationId,
  conversationId,
  threadId,
  replyToMessageId,
  onReplySent,
}: ComposerProps & { organizationId: string }) {
  const uploadLimit = useUploadLimit(organizationId);
  const uploads = useAttachmentUploads(uploadLimit);
  const { drafts, requests, persist } = useComposerDrafts();
  if (!drafts || !requests || !persist) throw new Error("Composer requires ComposerDraftProvider");
  const draftKey = composerDraftKey(organizationId, conversationId, threadId);
  const send = useSendMessage(organizationId, conversationId, threadId, () => uploads.clear());
  type VoiceSend = ReturnType<typeof captureVoiceDraft> & { file: File; replyToMessageId?: string };
  const [submission, setSubmission] = useState<VoiceSend | "saving" | null>(null);
  const voiceSend = submission === "saving" ? null : submission;
  const [draftError, setDraftError] = useState<Error | null>(null);
  const submitting = useRef(false);
  const submitDraft = (body: string, onSuccess: () => void, replyId?: string) => {
    if (submitting.current) return;
    submitting.current = true;
    setSubmission("saving");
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
      .catch(setDraftError)
      .finally(() => {
        submitting.current = false;
        setSubmission(null);
      });
  };
  const submitVoice = useEffectEvent((intent: VoiceSend) =>
    submitDraft(intent.body, intent.onSuccess, intent.replyToMessageId),
  );
  const uploadFailed = uploads.items.some((item) => item.status === "failed");
  if (
    voiceSend &&
    (uploadFailed || uploads.error || !uploads.items.some((item) => item.file === voiceSend.file))
  )
    setSubmission(null);
  useEffect(() => {
    if (!voiceSend || !uploads.ready) return;
    submitVoice(voiceSend);
  }, [voiceSend, uploads.ready]);
  return {
    draftKey,
    uploads,
    maxBytes: uploadLimit.bytes,
    pending: send.isPending || submission !== null,
    error: draftError ?? send.error,
    canSendVoice: () => (drafts.get(draftKey)?.length ?? 0) <= messageMaxLength && !uploadFailed,
    queueVoice: (file: File) =>
      setSubmission({ file, replyToMessageId, ...captureVoiceDraft(drafts, draftKey) }),
    onSend: (body: string, onSuccess: () => void) => submitDraft(body, onSuccess, replyToMessageId),
  };
}

function DestinationComposer(props: ComposerProps & { organizationId: string }) {
  const { conversationId, threadId, label } = props;
  const prefetchReferences = usePrefetchReferences(conversationId, threadId);
  const { uploads, maxBytes, pending, draftKey, canSendVoice, queueVoice, error, onSend } =
    useDestinationSend(props);
  const mobilePwa = useMobilePwa();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const voice = useVoiceRecording({
    maxBytes,
    mobilePwa,
    metering: mobilePwa && !reducedMotion,
    onRecorded: (file, intent) => {
      uploads.add([file]);
      if (intent === "send") queueVoice(file);
    },
  });
  const recording = voice.phase !== "idle";
  const hasAttachments = uploads.items.length > 0;
  return (
    <div className="shrink-0" onKeyDownCapture={prefetchReferences}>
      <FileDropZone
        label="Message attachments"
        disabled={pending || recording}
        onFiles={uploads.add}
        className="relative z-10"
      >
        <UnsavedChangesGuard
          dirty={hasAttachments || recording}
          name="Message attachments"
          description="Your selected files haven’t been sent."
        />
        <ComposerView
          draftKey={draftKey}
          conversationId={conversationId}
          threadId={threadId}
          label={label}
          hasAttachments={hasAttachments}
          attachmentsReady={!recording && (!hasAttachments || uploads.ready)}
          recordingControls={
            recording && mobilePwa ? (
              <VoiceRecordingBar recording={voice} canSend={!pending && canSendVoice()} />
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
          error={error}
          onSend={onSend}
        />
      </FileDropZone>
    </div>
  );
}
