import { IconAction } from "@/components/feedback/actions/icon-action";
import type { MeetingParticipantView } from "@/components/meetings/room/meeting-view-types";
import { PersonAvatar } from "@/components/people/person-avatar";
import { cn } from "cn";
import { Maximize2, MicOff } from "lucide-react";

export function MeetingParticipantTile({
  participant,
  focused = false,
  onFocus,
}: {
  participant: MeetingParticipantView;
  focused?: boolean;
  onFocus?: () => void;
}) {
  return (
    <div
      aria-label={`${participant.name}${participant.local ? ", you" : ""}${participant.speaking ? ", speaking" : ""}`}
      className={cn(
        "relative flex aspect-video min-h-0 min-w-0 items-center justify-center overflow-hidden rounded-lg border bg-inset",
        participant.speaking && "border-primary ring-1 ring-primary",
        focused && "aspect-auto h-full w-full",
      )}
    >
      {participant.video ? (
        <div className="absolute inset-0 [&_video]:h-full [&_video]:w-full [&_video]:object-cover">
          {participant.video}
        </div>
      ) : (
        <div className="flex min-h-0 items-center justify-center overflow-hidden px-4 pt-2 pb-10">
          <PersonAvatar name={participant.name} image={participant.image} size="xl" />
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-surface px-3 py-2 text-foreground">
        {participant.microphoneEnabled === false && (
          <MicOff
            aria-label="Microphone muted"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        )}
        <span className="min-w-0 flex-1 truncate text-xs font-medium">
          {participant.name}
          {participant.local && " (you)"}
          {participant.host && " · Host"}
        </span>
        {onFocus && (
          <IconAction label={`Focus ${participant.name}`} size="icon-xs" onClick={onFocus}>
            <Maximize2 />
          </IconAction>
        )}
      </div>
    </div>
  );
}
