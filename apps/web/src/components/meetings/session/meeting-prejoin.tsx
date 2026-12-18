import type { ReactNode } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { InlineNotice } from "@/components/feedback/inline-notice";
import type { MeetingSessionAccessibility } from "@/components/meetings/room/meeting-accessibility";
import {
  MeetingControls,
  type MeetingControlsProps,
} from "@/components/meetings/room/meeting-room-view";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useNow } from "@/hooks/timing/use-now";
import { TriangleAlert, VideoOff } from "lucide-react";

const endedCopy = {
  removed: [
    "You were removed from this meeting",
    "Your microphone, camera, and screen sharing have stopped. Channel access is checked separately.",
  ],
  idle: [
    "You left this idle meeting",
    "Nobody spoke for a while, so you left automatically. Your microphone, camera, and screen sharing have stopped.",
  ],
  "timed-out": [
    "Time’s up. This meeting has ended.",
    "The selected time limit was reached. Your microphone, camera, and screen sharing have stopped.",
  ],
  ended: [
    "This meeting has ended",
    "Your conversation and shared messages are still available in the channel.",
  ],
} as const;

export function MeetingEnded({
  removed,
  idle,
  timedOut,
  endsAt,
  onClose,
  accessibility,
}: {
  removed: boolean;
  idle?: boolean;
  timedOut?: boolean;
  endsAt?: string;
  onClose: () => void;
  accessibility: MeetingSessionAccessibility;
}) {
  const endedAt = useNow(false);
  let reason: keyof typeof endedCopy = "ended";
  if (removed) reason = "removed";
  else if (idle) reason = "idle";
  else if (timedOut || (endsAt && endedAt >= Date.parse(endsAt))) reason = "timed-out";
  const [title, description] = endedCopy[reason];
  return (
    <ContentNotice
      {...accessibility}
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

const cameraLabels = {
  off: "Your camera is off",
  starting: "Starting your camera…",
  blocked: "Camera access is blocked",
  unavailable: "Your camera is unavailable",
} as const;

export function MeetingPrejoin({
  preview,
  controls,
  pending,
  error,
  onJoin,
  onCancel,
  cameraStatus,
  joinDisabled,
  durationMinutes,
  accessibility,
}: {
  preview: ReactNode;
  controls: MeetingControlsProps;
  pending: boolean;
  error?: string | null;
  onJoin: () => void;
  onCancel: () => void;
  cameraStatus: keyof typeof cameraLabels;
  joinDisabled: boolean;
  durationMinutes?: number;
  accessibility: MeetingSessionAccessibility;
}) {
  return (
    <div
      role="region"
      {...accessibility}
      className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-auto p-4 sm:p-6"
    >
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
              <p className="text-sm">{cameraLabels[cameraStatus]}</p>
            </div>
          )}
          <MeetingControls {...controls} preview pending={pending} />
          {error && (
            <div className="absolute inset-x-4 top-4">
              <InlineNotice icon={TriangleAlert} tone="warning">
                {error}
              </InlineNotice>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" disabled={pending} onClick={onCancel}>
            Cancel
          </Button>
          <PendingButton pending={pending} disabled={joinDisabled} onClick={onJoin}>
            Join meeting
          </PendingButton>
        </div>
      </div>
    </div>
  );
}
