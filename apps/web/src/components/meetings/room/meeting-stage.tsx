import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

import { cameraQuality } from "../media/demand";
import type { CameraQuality } from "../media/types";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PersonAvatar } from "@/components/people/person-avatar";
import { cn } from "cn";
import { Grid2X2, Maximize2, MicOff, Users } from "lucide-react";

export type MeetingParticipantView = {
  id: string;
  name: string;
  image?: string | null;
  organizationName?: string;
  local: boolean;
  host: boolean;
  microphoneEnabled?: boolean;
  speaking?: boolean;
  video?: ReactNode;
};

type MeetingLayoutStyle = CSSProperties & {
  [property: `--meeting-${string}`]: string | number;
};

function MeetingParticipantTile({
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

export function MeetingStage({
  participants,
  screenShare,
  onVisibleParticipantsChange,
}: {
  participants: MeetingParticipantView[];
  screenShare?: { name: string; content: ReactNode };
  onVisibleParticipantsChange?: (ids: string[], qualities: Record<string, CameraQuality>) => void;
}) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0, gap: 0 });
  useEffect(() => {
    if (!viewport) return;
    const observer = new ResizeObserver(([entry]) => {
      setBounds({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
        gap: Number.parseFloat(getComputedStyle(viewport).gap) || 0,
      });
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [viewport]);
  const focused = participants.find((participant) => participant.id === focusedId);
  const participantIds = participants.map((participant) => participant.id).join(",");
  const sharing = !!screenShare;
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  useEffect(() => {
    if (!participantIds) {
      // oxlint-disable-next-line react/set-state-in-effect -- Clear observations when there are no DOM targets left to report exits.
      setVisibleIds([]);
      return;
    }
    if (!viewport || !onVisibleParticipantsChange) return;
    const visible = new Map<Element, string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target.getAttribute("data-meeting-participant");
          if (!id) continue;
          if (entry.isIntersecting) visible.set(entry.target, id);
          else visible.delete(entry.target);
        }
        const ids = [...new Set(visible.values())].sort();
        setVisibleIds((previous) => (previous.join(",") === ids.join(",") ? previous : ids));
      },
      { root: viewport, threshold: 0.1 },
    );
    for (const element of viewport.querySelectorAll("[data-meeting-participant]"))
      observer.observe(element);
    return () => observer.disconnect();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Re-observe replaced stage and filmstrip nodes when the layout or participant IDs change.
  }, [focusedId, onVisibleParticipantsChange, participantIds, sharing, viewport]);
  let layout = { columns: 1, width: 0, height: 0, tileWidth: 0 };
  for (let columns = 1; columns <= participants.length; columns++) {
    const rows = Math.ceil(participants.length / columns);
    const tileWidth = Math.max(
      0,
      Math.min(
        (bounds.width - bounds.gap * (columns - 1)) / columns,
        (((bounds.height - bounds.gap * (rows - 1)) / rows) * 16) / 9,
      ),
    );
    if (tileWidth > layout.tileWidth) {
      layout = {
        columns,
        tileWidth,
        width: tileWidth * columns + bounds.gap * (columns - 1),
        height: ((tileWidth * 9) / 16) * rows + bounds.gap * (rows - 1),
      };
    }
  }
  const qualityPairs = visibleIds
    .map((id) => `${id}:${cameraQuality(id, focused?.id ?? null, sharing, layout.tileWidth)}`)
    .join(",");
  useEffect(() => {
    const qualities: Record<string, CameraQuality> = {};
    for (const pair of qualityPairs.split(",").filter(Boolean)) {
      const [id, quality] = pair.split(":");
      if (id && (quality === "high" || quality === "low")) qualities[id] = quality;
    }
    onVisibleParticipantsChange?.(Object.keys(qualities), qualities);
  }, [qualityPairs, onVisibleParticipantsChange]);
  if (participants.length === 0)
    return (
      <ContentNotice
        icon={Users}
        title="Connecting to the meeting"
        description="Your meeting will appear here when the connection is ready."
      />
    );
  const staged = screenShare || focused;
  const filmstripHeight = bounds.height / 4;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden p-3 sm:p-4">
      {participants.length === 1 && !screenShare && (
        <div role="status" className="flex flex-col gap-1 text-center">
          <p className="text-sm font-medium">You’re the first one here</p>
          <p className="text-xs text-muted-foreground">
            Other channel members can join this meeting. Chat stays in the channel.
          </p>
        </div>
      )}
      <div ref={setViewport} className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden">
        {staged ? (
          <>
            <div
              data-meeting-participant={screenShare ? undefined : focused?.id}
              className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden rounded-lg border bg-inset"
            >
              {screenShare ? (
                <div className="flex h-full min-h-0 w-full flex-col">
                  <p className="shrink-0 px-3 py-2 text-xs text-muted-foreground">
                    {screenShare.name === "You"
                      ? "You are sharing"
                      : `${screenShare.name} is sharing`}
                  </p>
                  <div className="min-h-0 flex-1 overflow-hidden [&_video]:h-full [&_video]:w-full [&_video]:object-contain">
                    {screenShare.content}
                  </div>
                </div>
              ) : (
                focused && <MeetingParticipantTile participant={focused} focused />
              )}
              {!screenShare && (
                <div className="absolute top-2 right-2">
                  <IconAction
                    label="Show everyone"
                    variant="outline"
                    onClick={() => setFocusedId(null)}
                  >
                    <Grid2X2 />
                  </IconAction>
                </div>
              )}
            </div>
            <div
              aria-label="Meeting participants"
              className="flex h-(--meeting-filmstrip-height) max-h-28 min-h-0 shrink-0 gap-2 overflow-x-auto overflow-y-hidden pb-1"
              style={
                {
                  "--meeting-filmstrip-height": `${filmstripHeight}px`,
                } satisfies MeetingLayoutStyle
              }
            >
              {participants.map((participant) => (
                <div
                  key={participant.id}
                  data-meeting-participant={participant.id}
                  className="aspect-video h-full shrink-0"
                >
                  <MeetingParticipantTile
                    participant={participant}
                    onFocus={screenShare ? undefined : () => setFocusedId(participant.id)}
                  />
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center">
            <div
              aria-label="Meeting participants"
              className="grid h-(--meeting-grid-height) w-(--meeting-grid-width) shrink-0 auto-rows-fr grid-cols-(--meeting-grid-columns) gap-3"
              style={
                {
                  "--meeting-grid-width": `${layout.width}px`,
                  "--meeting-grid-height": `${layout.height}px`,
                  "--meeting-grid-columns": `repeat(${layout.columns * 2}, minmax(0, 1fr))`,
                } satisfies MeetingLayoutStyle
              }
            >
              {participants.map((participant, index) => {
                const row = Math.floor(index / layout.columns);
                const rowCount = Math.min(
                  layout.columns,
                  participants.length - row * layout.columns,
                );
                return (
                  <div
                    key={participant.id}
                    data-meeting-participant={participant.id}
                    className="col-(--meeting-column) row-(--meeting-row) min-h-0 min-w-0 [&>div]:h-full [&>div]:w-full"
                    style={
                      {
                        "--meeting-column": `${layout.columns - rowCount + (index % layout.columns) * 2 + 1} / span 2`,
                        "--meeting-row": row + 1,
                      } satisfies MeetingLayoutStyle
                    }
                  >
                    <MeetingParticipantTile
                      participant={participant}
                      onFocus={() => setFocusedId(participant.id)}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
