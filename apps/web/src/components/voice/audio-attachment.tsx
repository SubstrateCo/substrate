import type { DictationAPI } from "@substrate/contracts/desktop/dictation-ipc";
import type { Attachment } from "@substrate/contracts/files/attachments";
import { transcriptionLeaseMs } from "@substrate/contracts/files/transcription";

import { useEffect, useState } from "react";

import { TranscriptText } from "./transcript-text";
import { MediaPlayer } from "@/components/attachments/media-player";
import { IconAction } from "@/components/feedback/actions/icon-action";
import {
  contextMenuKit,
  dropdownMenuKit,
  type MenuKit,
} from "@/components/layout/actions/menu-kit";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuTrigger, ContextMenuContent } from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
} from "@/components/ui/dropdown-menu";
import { Item, ItemContent } from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import { useMobilePwa } from "@/hooks/media/use-mobile-pwa";
import { dictationBridge } from "@/lib/desktop/bridges";
import { formatFileSize } from "@/lib/files/format-size";
import { useDictationStatus } from "@/queries/desktop/dictation";
import { useTranscribeAttachment, type TranscriptionTarget } from "@/queries/files/transcription";
import { AudioLines, Download, Ellipsis, FileText, RefreshCw } from "lucide-react";

type AudioAttachmentProps = {
  attachment: Attachment;
  href: string;
  playbackHref: string;
  target?: TranscriptionTarget;
};

export function AudioAttachment(props: AudioAttachmentProps) {
  const bridge = dictationBridge();
  return bridge && props.target ? (
    <ConnectedAudioAttachment {...props} target={props.target} bridge={bridge} />
  ) : (
    <AudioAttachmentView {...props} />
  );
}

function ConnectedAudioAttachment({
  bridge,
  target,
  ...props
}: AudioAttachmentProps & {
  bridge: DictationAPI;
  target: TranscriptionTarget;
}) {
  const status = useDictationStatus(bridge);
  const transcribe = useTranscribeAttachment(target, bridge, props.attachment.size);
  return (
    <AudioAttachmentView
      {...props}
      busy={transcribe.isPending}
      onTranscribe={status.data?.installed ? () => transcribe.mutate() : undefined}
    />
  );
}

function AudioAttachmentView({
  attachment,
  href,
  playbackHref,
  busy = false,
  onTranscribe,
}: AudioAttachmentProps & { busy?: boolean; onTranscribe?: () => void }) {
  const transcript = attachment.transcription;
  const isVoiceNote = attachment.filename.startsWith("Voice note ");
  const { processing, expired } = useTranscriptionLease(transcript);
  const pending = busy || processing;
  const completed = transcript?.status === "completed";
  const mobilePwa = useMobilePwa();
  const showTranscribe = !completed && !(isVoiceNote && mobilePwa);
  const download = () => {
    const link = document.createElement("a");
    link.href = href;
    link.download = attachment.filename;
    link.click();
  };
  const menuItems = (kit: MenuKit) => {
    const { Sub, SubTrigger, SubContent, Item, Separator } = kit;
    return (
      <>
        {showTranscribe && (
          <>
            <Sub>
              <SubTrigger disabled={pending}>
                <FileText aria-hidden="true" />
                Transcribe
              </SubTrigger>
              <SubContent>
                <Item disabled={!onTranscribe || pending} onSelect={onTranscribe}>
                  <AudioLines aria-hidden="true" />
                  {onTranscribe ? "Hex · Local" : "Hex · Desktop required"}
                </Item>
                {kit === contextMenuKit && <Item disabled>Visible to this conversation</Item>}
              </SubContent>
            </Sub>
            <Separator />
          </>
        )}
        <Item onSelect={download}>
          <Download aria-hidden="true" />
          Download
        </Item>
      </>
    );
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <Item variant="outline" asChild>
          <section
            aria-label={`Audio attachment ${attachment.filename}`}
            className="group/row w-full max-w-2xl min-w-0"
          >
            <ItemContent>
              <div className="flex min-w-0 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <MediaPlayer
                    src={playbackHref}
                    filename={attachment.filename}
                    contentType={attachment.contentType}
                  />
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconAction label="Audio actions">
                      <Ellipsis aria-hidden="true" />
                    </IconAction>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {menuItems(dropdownMenuKit)}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {(!isVoiceNote || pending) && (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {!isVoiceNote && (
                    <span className="min-w-0 truncate">
                      {attachment.filename} · {formatFileSize(attachment.size)}
                    </span>
                  )}
                  {pending && (
                    <span aria-live="polite" className="flex items-center gap-2">
                      <Spinner />
                      Transcribing with Hex…
                    </span>
                  )}
                </div>
              )}
              <TranscriptionResult
                transcript={transcript}
                pending={pending}
                expired={expired}
                retry={onTranscribe}
              />
            </ItemContent>
          </section>
        </Item>
      </ContextMenuTrigger>
      <ContextMenuContent>{menuItems(contextMenuKit)}</ContextMenuContent>
    </ContextMenu>
  );
}

function useTranscriptionLease(transcript: Attachment["transcription"]) {
  const [expiredId, setExpiredId] = useState<string | null>(null);
  useEffect(() => {
    if (transcript?.status !== "processing") return;
    const timer = setTimeout(
      () => setExpiredId(transcript.id),
      Math.max(0, Date.parse(transcript.requestedAt) + transcriptionLeaseMs - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [transcript?.id, transcript?.requestedAt, transcript?.status]);
  const expired = !!transcript && expiredId === transcript.id;
  const processing = transcript?.status === "processing" && !expired;
  return { processing, expired };
}

function TranscriptionResult({
  transcript,
  pending,
  expired,
  retry,
}: {
  transcript: Attachment["transcription"];
  pending: boolean;
  expired: boolean;
  retry?: () => void;
}) {
  if (!transcript || (pending && transcript.status !== "completed")) return null;
  return (
    <div aria-live="polite" className="space-y-1 pt-1">
      {transcript.status === "completed" ? (
        <TranscriptText text={transcript.text ?? ""} />
      ) : (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {expired ? "Transcription was interrupted." : "Couldn’t transcribe this audio."}
          </span>
          {retry && (
            <Button type="button" variant="link" size="xs" onClick={retry}>
              <RefreshCw aria-hidden="true" />
              Retry
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
