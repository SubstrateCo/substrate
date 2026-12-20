import type { VoiceRecording } from "./use-voice-recording";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Mic, Square, X } from "lucide-react";

export function VoiceRecordControl({
  disabled,
  recording,
}: {
  disabled: boolean;
  recording: VoiceRecording;
}) {
  if (!("mediaDevices" in navigator) || typeof MediaRecorder === "undefined") return null;
  const { phase, seconds } = recording;
  if (phase === "idle")
    return (
      <IconAction
        label="Record voice note"
        type="button"
        disabled={disabled}
        onClick={() => void recording.start()}
      >
        <Mic aria-hidden="true" />
      </IconAction>
    );
  let label = `Recording ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  if (phase === "starting") label = "Opening microphone…";
  else if (phase === "stopping") label = "Finishing…";
  return (
    <div role="group" aria-label="Voice recording" className="flex items-center gap-2">
      <IconAction type="button" label="Cancel recording" onClick={() => recording.cancel()}>
        <X aria-hidden="true" />
      </IconAction>
      <span role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
        {phase === "recording" ? (
          <Mic aria-hidden="true" className="size-4 text-primary" />
        ) : (
          <Spinner />
        )}
        {label}
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={phase !== "recording"}
        onClick={() => recording.stop()}
      >
        <Square aria-hidden="true" />
        Stop
      </Button>
    </div>
  );
}
