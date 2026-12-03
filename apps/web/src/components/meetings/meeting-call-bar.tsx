import { useState } from "react";

import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { IconAction } from "@/components/feedback/icon-action";
import { Button } from "@/components/ui/button";
import { LogOut, Maximize2, Mic, MicOff, Video, VideoOff, MonitorUp } from "lucide-react";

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
}) {
  const [leaving, setLeaving] = useState(false);
  return (
    <>
      <div
        role="region"
        aria-label="Ongoing meeting"
        className="flex min-w-0 shrink-0 items-center gap-2 border-b bg-inset px-4 py-2"
      >
        <Video aria-hidden="true" className="size-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{title}</p>
          <p role="status" className="text-xs text-muted-foreground">
            {reconnecting ? "Reconnecting…" : `${count} in meeting`}
          </p>
        </div>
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
          Return
        </Button>
        <IconAction
          label="Leave meeting"
          variant="destructive-ghost"
          onClick={() => setLeaving(true)}
        >
          <LogOut />
        </IconAction>
      </div>
      {leaving && (
        <ConfirmDialog
          destructive
          title="Leave meeting?"
          description={
            count > 1
              ? "The meeting will continue for everyone else."
              : "You are the only person here. Your channel messages will remain available."
          }
          confirmLabel="Leave meeting"
          onConfirm={() => {
            setLeaving(false);
            onLeave();
          }}
          onClose={() => setLeaving(false)}
        />
      )}
    </>
  );
}
