import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

import { cameraQuality } from "../media/demand";
import { useParticipantSpeaking, useSpeakingRosterVersion } from "../media/speaking";
import type { CameraQuality } from "../media/types";
import { meetingParticipantAccessibility } from "./meeting-accessibility";
import { MeetingScreenShares, type MeetingScreenShareView } from "./meeting-screen-shares";
import { stageLimit, updateStageRoster, type StageRoster } from "./stage-roster";
import { StageTile } from "./stage-tile";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { initials } from "@/lib/people/initials";
import { Grid2X2, Maximize2, MicOff, Users } from "lucide-react";

export type MeetingParticipantConnection = "connecting" | "reconnecting";

export type MeetingParticipantView = {
  id: string;
  name: string;
  image?: string | null;
  organizationName?: string;
  local: boolean;
  host: boolean;
  microphoneEnabled?: boolean;
  speaking?: boolean;
  /** Shown on this participant's tile while their media connects. */
  connection?: MeetingParticipantConnection;
  video?: ReactNode;
};

type MeetingLayoutStyle = CSSProperties & {
  [property: `--meeting-${string}`]: string | number;
};

/** Bottom padding in pixels of the filmstrip (`pb-1`), which keeps its scrollbar off the tiles. */
const filmstripPadding = 4;

function videoHeight(width: number) {
  return (width * 9) / 16;
}

function videoWidth(height: number) {
  return (height * 16) / 9;
}

/** Media that arrives within this time never shows a connection overlay. */
const overlayDelayMs = 1_500;

/** Returns the connection state only after it has lasted `overlayDelayMs`. */
function useLastingConnection(connection: MeetingParticipantConnection | undefined) {
  const [lasting, setLasting] = useState<MeetingParticipantConnection>();
  useEffect(() => {
    if (!connection) return;
    const timer = setTimeout(() => setLasting(connection), overlayDelayMs);
    return () => {
      clearTimeout(timer);
      setLasting(undefined);
    };
  }, [connection]);
  return lasting === connection ? lasting : undefined;
}

function MeetingParticipantMedia({ participant }: { participant: MeetingParticipantView }) {
  const connection = useLastingConnection(participant.connection);
  return (
    <>
      {participant.video ? (
        <div className="absolute inset-0">{participant.video}</div>
      ) : (
        <Avatar aria-hidden="true" size="stage">
          {participant.image && <AvatarImage src={participant.image} alt="" />}
          <AvatarFallback>{initials(participant.name)}</AvatarFallback>
        </Avatar>
      )}
      {participant.microphoneEnabled === false && (
        <span className="absolute top-2 right-2 flex size-6 items-center justify-center rounded-full bg-surface/85 text-muted-foreground">
          <MicOff aria-label="Microphone muted" className="size-3.5" />
        </span>
      )}
      {connection && (
        <div
          role="status"
          className="absolute inset-0 flex items-center justify-center gap-2 bg-inset/80 text-xs text-muted-foreground"
        >
          <Spinner aria-hidden="true" />
          {connection === "reconnecting" ? "Reconnecting…" : "Connecting…"}
        </div>
      )}
    </>
  );
}

function MeetingParticipantTile({
  participant,
  focused = false,
  onFocus,
  onUnfocus,
}: {
  participant: MeetingParticipantView;
  focused?: boolean;
  onFocus?: () => void;
  onUnfocus?: () => void;
}) {
  const speaking = useParticipantSpeaking(
    participant.id,
    participant.microphoneEnabled,
    participant.speaking,
  );
  const view = speaking === participant.speaking ? participant : { ...participant, speaking };
  let action: ReactNode;
  if (focused && onUnfocus) {
    action = (
      <IconAction label="Show everyone" size="icon-xs" onClick={onUnfocus}>
        <Grid2X2 />
      </IconAction>
    );
  } else if (onFocus) {
    action = (
      <IconAction label={`Focus ${view.name}`} size="icon-xs" onClick={onFocus}>
        <Maximize2 />
      </IconAction>
    );
  }
  return (
    <StageTile
      data-meeting-participant={focused ? view.id : undefined}
      {...meetingParticipantAccessibility(view, "tile")}
      fill={focused}
      highlighted={view.microphoneEnabled !== false && Boolean(view.speaking)}
      hoverAction
      label={
        <>
          {view.name}
          {view.local && " (you)"}
          {view.host && " · Host"}
        </>
      }
      action={action}
    >
      <MeetingParticipantMedia participant={view} />
    </StageTile>
  );
}

export function MeetingStage({
  participants: allParticipants,
  screenShares,
  onVisibleSharesChange,
  onVisibleParticipantsChange,
}: {
  participants: MeetingParticipantView[];
  screenShares?: MeetingScreenShareView[];
  onVisibleSharesChange?: (ids: string[] | undefined) => void;
  onVisibleParticipantsChange?: (qualities: Record<string, CameraQuality>) => void;
}) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const screenShare = Boolean(screenShares?.length);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0, gap: 0 });
  const limit = stageLimit(bounds.width, Boolean(screenShare));
  const overflowing = allParticipants.length > limit;
  const { store: speakingStore, version: speakingVersion } = useSpeakingRosterVersion(overflowing);
  const nextStage = (previous: StageRoster) => {
    const rosterParticipants =
      overflowing && speakingStore
        ? allParticipants.map((participant) => ({
            ...participant,
            speaking:
              participant.microphoneEnabled === false ? false : speakingStore.get(participant.id),
          }))
        : allParticipants;
    return {
      allParticipants,
      limit,
      focusedId,
      speakingVersion,
      roster: updateStageRoster(previous, rosterParticipants, limit, focusedId),
    };
  };
  const [stage, setStage] = useState(() => nextStage({ ids: [], activity: {}, speaking: [] }));
  const { roster } = stage;
  const rosterInputsChanged =
    stage.allParticipants !== allParticipants ||
    stage.limit !== limit ||
    stage.focusedId !== focusedId;
  if (rosterInputsChanged || stage.speakingVersion !== speakingVersion) setStage(nextStage(roster));
  const participants = roster.ids.flatMap((id) => {
    const participant = allParticipants.find((item) => item.id === id);
    return participant ? [participant] : [];
  });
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
  if (!participantIds && visibleIds.length) setVisibleIds([]);
  useEffect(() => {
    if (!viewport || !participantIds || !onVisibleParticipantsChange) return;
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
        videoWidth((bounds.height - bounds.gap * (rows - 1)) / rows),
      ),
    );
    if (tileWidth > layout.tileWidth) {
      layout = {
        columns,
        tileWidth,
        width: tileWidth * columns + bounds.gap * (columns - 1),
        height: videoHeight(tileWidth) * rows + bounds.gap * (rows - 1),
      };
    }
  }
  const qualityPairs = visibleIds
    .filter((id) => roster.ids.includes(id))
    .map((id) => `${id}:${cameraQuality(id, focused?.id ?? null, sharing, layout.tileWidth)}`)
    .join(",");
  useEffect(() => {
    const qualities: Record<string, CameraQuality> = {};
    for (const pair of qualityPairs.split(",").filter(Boolean)) {
      const [id, quality] = pair.split(":");
      if (id && (quality === "high" || quality === "low")) qualities[id] = quality;
    }
    onVisibleParticipantsChange?.(qualities);
  }, [qualityPairs, onVisibleParticipantsChange]);
  if (participants.length === 0)
    return <ContentNotice icon={Users} title="Connecting to the meeting" />;
  const staged = screenShare || focused;
  // A focused participant's video already fills the stage, so the filmstrip leaves them out.
  const filmstrip = participants.filter((participant) => screenShare || participant !== focused);
  const filmstripHeight = Math.min(bounds.height / 4, 128);
  const filmstripTileWidth = videoWidth(Math.max(0, filmstripHeight - filmstripPadding));
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden p-3 sm:p-4">
      {allParticipants.length > participants.length && (
        <p role="status" className="text-xs text-muted-foreground">
          Showing {participants.length} of {allParticipants.length} participants. Open Participants
          to see everyone.
        </p>
      )}
      <div ref={setViewport} className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden">
        {staged ? (
          <>
            {screenShare ? (
              <div className="group/tile relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                <MeetingScreenShares
                  shares={screenShares!}
                  onVisibleSharesChange={onVisibleSharesChange}
                />
              </div>
            ) : (
              focused && (
                <MeetingParticipantTile
                  participant={focused}
                  focused
                  onUnfocus={() => setFocusedId(null)}
                />
              )
            )}
            {filmstrip.length > 0 && (
              <div
                role="group"
                aria-label="Meeting participants"
                className="flex h-(--meeting-filmstrip-height) min-h-0 shrink-0 gap-2 overflow-x-auto overflow-y-hidden pb-1"
                style={
                  {
                    "--meeting-filmstrip-height": `${filmstripHeight}px`,
                  } satisfies MeetingLayoutStyle
                }
              >
                {filmstrip.map((participant) => (
                  <div
                    key={participant.id}
                    data-meeting-participant={participant.id}
                    className="h-full w-(--meeting-filmstrip-tile-width) shrink-0"
                    style={
                      {
                        "--meeting-filmstrip-tile-width": `${filmstripTileWidth}px`,
                      } satisfies MeetingLayoutStyle
                    }
                  >
                    <MeetingParticipantTile
                      participant={participant}
                      onFocus={screenShare ? undefined : () => setFocusedId(participant.id)}
                    />
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center">
            <div
              role="group"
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
