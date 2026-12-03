import { useState } from "react";

import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { IconAction } from "@/components/feedback/icon-action";
import type { MeetingControlsProps } from "@/components/meetings/meeting-view-types";
import { Button } from "@/components/ui/button";
import { LogOut, Mic, MicOff, MonitorUp, Settings, Video, VideoOff } from "lucide-react";

export function MeetingControls({
  microphoneEnabled,
  cameraEnabled,
  sharing,
  disabled,
  onMicrophone,
  onCamera,
  onShare,
  onDevices,
  onLeave,
  participantCount = 1,
}: MeetingControlsProps) {
  const [leaving, setLeaving] = useState(false);
  return (
    <>
      <div
        role="group"
        aria-label="Meeting controls"
        className="flex flex-wrap items-center justify-center gap-2"
      >
        <IconAction
          label={microphoneEnabled ? "Mute microphone" : "Unmute microphone"}
          variant={microphoneEnabled ? "accent" : "outline"}
          size="icon"
          aria-pressed={microphoneEnabled}
          disabled={disabled}
          onClick={onMicrophone}
        >
          {microphoneEnabled ? <Mic /> : <MicOff />}
        </IconAction>
        <IconAction
          label={cameraEnabled ? "Turn camera off" : "Turn camera on"}
          variant={cameraEnabled ? "accent" : "outline"}
          size="icon"
          aria-pressed={cameraEnabled}
          disabled={disabled}
          onClick={onCamera}
        >
          {cameraEnabled ? <Video /> : <VideoOff />}
        </IconAction>
        <IconAction
          label={sharing ? "Stop sharing" : "Share screen"}
          variant={sharing ? "accent" : "outline"}
          size="icon"
          aria-pressed={sharing}
          disabled={disabled}
          onClick={onShare}
        >
          <MonitorUp />
        </IconAction>
        <IconAction
          label="Device settings"
          variant="outline"
          size="icon"
          disabled={disabled}
          onClick={onDevices}
        >
          <Settings />
        </IconAction>
        <Button
          className="ml-2"
          variant="destructive"
          disabled={disabled}
          onClick={() => setLeaving(true)}
        >
          <LogOut /> Leave
        </Button>
      </div>
      {leaving && (
        <ConfirmDialog
          destructive
          title="Leave meeting?"
          description={
            participantCount > 1
              ? "The meeting will continue for everyone else. You can rejoin from this channel."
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
