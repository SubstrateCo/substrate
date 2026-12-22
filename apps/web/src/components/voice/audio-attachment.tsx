import type { DictationAPI } from "@substrate/contracts/desktop/dictation-ipc";
import type { Attachment } from "@substrate/contracts/files/attachments";
import { transcriptionLeaseMs } from "@substrate/contracts/files/transcription";

import { useEffect, useState } from "react";

import { TranscriptText } from "./transcript-text";
import { MediaPlayer } from "@/components/attachments/media-player";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
  ContextMenuSeparator,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Item, ItemContent } from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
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
      available={!!status.data?.installed}
      busy={transcribe.isPending}
      onTranscribe={() => transcribe.mutate()}
    />
  );
}

function AudioAttachmentView({
  attachment,
  href,
  playbackHref,
  available = false,
  busy = false,
  onTranscribe,
}: AudioAttachmentProps & { available?: boolean; busy?: boolean; onTranscribe?: () => void }) {
  const transcript = attachment.transcription;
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
  const completed = transcript?.status === "completed";
  const canTranscribe = available && !busy && !processing && !completed;
  const providerLabel = available ? "Hex · Local" : "Hex · Desktop required";
  const download = () => {
    const link = document.createElement("a");
    link.href = href;
    link.download = attachment.filename;
    link.click();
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
                    {!completed && (
                      <>
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger disabled={busy || processing}>
                            <FileText aria-hidden="true" />
                            Transcribe
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent>
                            <DropdownMenuItem disabled={!canTranscribe} onSelect={onTranscribe}>
                              <AudioLines aria-hidden="true" />
                              {providerLabel}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuLabel>Visible to this conversation</DropdownMenuLabel>
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                        <DropdownMenuSeparator />
                      </>
                    )}
                    <DropdownMenuItem onSelect={download}>
                      <Download aria-hidden="true" />
                      Download
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="min-w-0 truncate">
                  {attachment.filename.startsWith("Voice note ")
                    ? "Voice note"
                    : attachment.filename}
                  {" · "}
                  {formatFileSize(attachment.size)}
                </span>
                {(transcript || busy) && (
                  <span aria-live="polite" className="flex items-center gap-2">
                    {(processing || busy) && <Spinner />}
                    {processing || busy
                      ? "Transcribing with Hex…"
                      : "Transcript"}
                  </span>
                )}
              </div>
              {(completed || (!!transcript && !processing && !busy)) && (
                <div aria-live="polite" className="space-y-1 pt-1">
                  {completed ? (
                    <TranscriptText text={transcript.text ?? ""} />
                  ) : (
                    !processing &&
                    !busy && (
                      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>
                          {expired
                            ? "Transcription was interrupted."
                            : "Couldn’t transcribe this audio."}
                        </span>
                        {available && (
                          <Button type="button" variant="link" size="xs" onClick={onTranscribe}>
                            <RefreshCw aria-hidden="true" />
                            Retry
                          </Button>
                        )}
                      </div>
                    )
                  )}
                </div>
              )}
            </ItemContent>
          </section>
        </Item>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {!completed && (
          <>
            <ContextMenuSub>
              <ContextMenuSubTrigger disabled={busy || processing}>
                <FileText aria-hidden="true" />
                Transcribe
              </ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuItem disabled={!canTranscribe} onSelect={onTranscribe}>
                  <AudioLines aria-hidden="true" />
                  {providerLabel}
                </ContextMenuItem>
                <ContextMenuItem disabled>Visible to this conversation</ContextMenuItem>
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSeparator />
          </>
        )}
        <ContextMenuItem onSelect={download}>
          <Download aria-hidden="true" />
          Download
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
