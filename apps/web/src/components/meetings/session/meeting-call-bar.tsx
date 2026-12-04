import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import {
  LogOut,
  Maximize2,
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  ArrowUpRight,
} from "lucide-react";

export function MeetingCallBar({
  title,
  count,
  microphoneEnabled,
  reconnecting,
  onMicrophone,
  onOpen,
  onLeave,
  cameraEnabled,
  sharing,
  onCamera,
  onStopSharing,
  onPopOut,
  poppedOut,
}: {
  title: string;
  count: number;
  microphoneEnabled: boolean;
  reconnecting: boolean;
  onMicrophone: () => void;
  onOpen: () => void;
  onLeave: () => void;
  cameraEnabled: boolean;
  sharing: boolean;
  onCamera: () => void;
  onStopSharing: () => void;
  onPopOut: () => void;
  poppedOut: boolean;
}) {
  return (
    <div
      role="region"
      aria-label="Ongoing meeting"
      className="flex min-w-0 shrink-0 flex-col gap-2 border-b bg-inset px-3 py-2 sm:flex-row sm:items-center"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Video aria-hidden="true" className="size-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{title}</p>
          <p role="status" className="text-xs text-muted-foreground">
            {reconnecting
              ? "Reconnecting…"
              : `${count} in meeting${sharing ? " · Sharing screen" : ""}`}
          </p>
        </div>
      </div>
      <div
        role="group"
        aria-label="Ongoing meeting controls"
        className="flex flex-wrap items-center justify-end gap-2"
      >
        <IconAction
          label={microphoneEnabled ? "Mute microphone" : "Unmute microphone"}
          aria-pressed={microphoneEnabled}
          onClick={onMicrophone}
        >
          {microphoneEnabled ? <Mic /> : <MicOff />}
        </IconAction>
        <IconAction
          label={cameraEnabled ? "Turn camera off" : "Turn camera on"}
          aria-pressed={cameraEnabled}
          onClick={onCamera}
        >
          {cameraEnabled ? <Video /> : <VideoOff />}
        </IconAction>
        {sharing && (
          <IconAction
            label="Stop sharing"
            variant="accent"
            aria-pressed={sharing}
            onClick={onStopSharing}
          >
            <MonitorUp />
          </IconAction>
        )}
        <Button variant="outline" size="sm" onClick={onOpen}>
          <Maximize2 />
          {poppedOut ? "Show call window" : "Open call"}
        </Button>
        {!poppedOut && (
          <IconAction label="Pop out call" onClick={onPopOut}>
            <ArrowUpRight />
          </IconAction>
        )}
        <Button aria-label="Leave meeting" variant="destructive-ghost" size="sm" onClick={onLeave}>
          <LogOut /> Leave
        </Button>
      </div>
    </div>
  );
}
