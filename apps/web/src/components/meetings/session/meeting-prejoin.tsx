import type { ReactNode } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { InlineNotice } from "@/components/feedback/inline-notice";
import type { MeetingControlsProps } from "@/components/meetings/room/meeting-room-view";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useNow } from "@/hooks/timing/use-now";
import { Mic, MicOff, Settings, TriangleAlert, Video, VideoOff } from "lucide-react";

export function MeetingEnded({
  removed,
  idle,
  timedOut,
  endsAt,
  onClose,
}: {
  removed: boolean;
  idle?: boolean;
  timedOut?: boolean;
  endsAt?: string;
  onClose: () => void;
}) {
  const endedAt = useNow(false);
  let title = removed ? "You were removed from this meeting" : "This meeting has ended";
  let description = removed
    ? "Your microphone, camera, and screen sharing have stopped. Channel access is checked separately."
    : "Your conversation and shared messages are still available in the channel.";
  if (idle) {
    title = "You left this idle meeting";
    description =
      "Nobody spoke for a while, so you left automatically. Your microphone, camera, and screen sharing have stopped.";
  }
  if (!removed && !idle && (timedOut || (endsAt && endedAt >= Date.parse(endsAt)))) {
    title = "Time’s up. This meeting has ended.";
    description =
      "The selected time limit was reached. Your microphone, camera, and screen sharing have stopped.";
  }
  return (
    <ContentNotice
      icon={VideoOff}
      title={title}
      description={description}
      action={
        <Button variant="outline" onClick={onClose}>
          Close window
        </Button>
      }
    />
  );
}

export function MeetingPrejoin({
  preview,
  controls: { microphoneEnabled, cameraEnabled, onMicrophone, onCamera, onDevices },
  pending,
  error,
  onJoin,
  onCancel,
  cameraStatus,
  joinDisabled,
  durationMinutes,
}: {
  preview: ReactNode;
  controls: MeetingControlsProps;
  pending: boolean;
  error?: string | null;
  onJoin: () => void;
  onCancel: () => void;
  cameraStatus: "off" | "starting" | "blocked" | "unavailable";
  joinDisabled: boolean;
  durationMinutes?: number;
}) {
  let cameraLabel = "Your camera is off";
  if (cameraStatus === "starting") cameraLabel = "Starting your camera…";
  if (cameraStatus === "blocked") cameraLabel = "Camera access is blocked";
  if (cameraStatus === "unavailable") cameraLabel = "Your camera is unavailable";
  return (
    <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-auto p-4 sm:p-6">
      <div className="flex w-full max-w-3xl flex-col gap-6">
        <div className="space-y-2">
          <Heading level={2} variant="record">
            Ready to join?
          </Heading>
          {durationMinutes && (
            <p className="text-sm text-muted-foreground">
              This call will end for everyone after{" "}
              {durationMinutes === 60 ? "1 hour" : `${durationMinutes} minutes`}.
            </p>
          )}
        </div>
        <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl border bg-inset [&_video]:h-full [&_video]:w-full [&_video]:object-cover">
          {preview || (
            <div className="flex flex-col items-center gap-3 text-muted-foreground">
              <VideoOff aria-hidden="true" className="size-8" />
              <p className="text-sm">{cameraLabel}</p>
            </div>
          )}
          <div
            role="group"
            aria-label="Preview controls"
            className="absolute inset-x-0 bottom-4 flex justify-center gap-2"
          >
            <IconAction
              label={microphoneEnabled ? "Mute microphone" : "Unmute microphone"}
              variant="outline"
              size="icon"
              aria-pressed={microphoneEnabled}
              disabled={pending}
              onClick={onMicrophone}
            >
              {microphoneEnabled ? <Mic /> : <MicOff />}
            </IconAction>
            <IconAction
              label={cameraEnabled ? "Turn camera off" : "Turn camera on"}
              variant="outline"
              size="icon"
              aria-pressed={cameraEnabled}
              disabled={pending}
              onClick={onCamera}
            >
              {cameraEnabled ? <Video /> : <VideoOff />}
            </IconAction>
            <IconAction
              label="Device settings"
              variant="outline"
              size="icon"
              disabled={pending}
              onClick={onDevices}
            >
              <Settings />
            </IconAction>
          </div>
          {/* Floats over the preview, so a device or join error does not move the Join row. */}
          {error && (
            <InlineNotice
              icon={TriangleAlert}
              tone="warning"
              className="absolute inset-x-4 top-4 w-auto"
            >
              {error}
            </InlineNotice>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-4">
          <div className="flex gap-2">
            <Button variant="outline" disabled={pending} onClick={onCancel}>
              Cancel
            </Button>
            <PendingButton pending={pending} disabled={joinDisabled} onClick={onJoin}>
              Join meeting
            </PendingButton>
          </div>
        </div>
      </div>
    </div>
  );
}
