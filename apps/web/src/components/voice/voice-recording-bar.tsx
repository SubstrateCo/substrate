import { RecordingWaveform } from "./recording-waveform";
import type { VoiceRecording } from "./use-voice-recording";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Send, Square, X } from "lucide-react";

export function VoiceRecordingBar({
  recording,
  canSend,
}: {
  recording: VoiceRecording;
  canSend: boolean;
}) {
  const active = recording.phase === "recording";
  let status = "Recording voice note";
  if (recording.phase === "starting") status = "Opening microphone…";
  else if (recording.phase === "stopping") status = "Finishing recording…";
  return (
    <div
      role="group"
      aria-label="Voice recording"
      className="flex w-full min-w-0 items-center gap-2"
    >
      <span role="status" className="sr-only">
        {status}
      </span>
      <IconAction
        type="button"
        label="Cancel recording"
        size="icon-touch"
        onClick={() => recording.cancel()}
      >
        <X aria-hidden="true" />
      </IconAction>
      <div className="min-w-0 flex-1">
        {active ? (
          <RecordingWaveform stream={recording.stream} audioContext={recording.audioContext} />
        ) : (
          <Spinner />
        )}
      </div>
      <span role="timer" className="text-xs text-muted-foreground tabular-nums">
        {Math.floor(recording.seconds / 60)}:{String(recording.seconds % 60).padStart(2, "0")}
      </span>
      <IconAction
        type="button"
        label="Stop recording"
        size="icon-touch"
        disabled={!active}
        onClick={() => recording.stop()}
      >
        <Square aria-hidden="true" />
      </IconAction>
      <Button
        type="button"
        size="icon-touch"
        aria-label="Send voice note"
        disabled={!active || !canSend}
        onClick={() => recording.stop("send")}
      >
        <Send aria-hidden="true" />
      </Button>
    </div>
  );
}
