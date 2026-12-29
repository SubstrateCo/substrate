import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

import { cameraQuality } from "../media/demand";
import { useParticipantSpeaking, useSpeakingRosterVersion } from "../media/speaking";
import type { CameraQuality } from "../media/types";
import { useOptionalMeetingSession } from "../session/meeting-session-context";
import { meetingParticipantAccessibility } from "./meeting-accessibility";
import { MeetingScreenShares } from "./meeting-screen-shares";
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
  connection?: MeetingParticipantConnection;
  video?: ReactNode;
};

type LayoutStyle = CSSProperties & { [property: `--meeting-${string}`]: string | number };

function computeGridLayout(count: number, bounds: { width: number; height: number; gap: number }) {
  let best = { columns: 1, width: 0, height: 0, tileWidth: 0 };
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const tileWidth = Math.max(
      0,
      Math.min(
        (bounds.width - bounds.gap * (columns - 1)) / columns,
        (((bounds.height - bounds.gap * (rows - 1)) / rows) * 16) / 9,
      ),
    );
    if (tileWidth > best.tileWidth) {
      best = {
        columns,
        tileWidth,
        width: tileWidth * columns + bounds.gap * (columns - 1),
        height: ((tileWidth * 9) / 16) * rows + bounds.gap * (rows - 1),
      };
    }
  }
  return best;
}

function ParticipantConnectionStatus({
  connection,
}: {
  connection?: MeetingParticipantConnection;
}) {
  const [lasting, setLasting] = useState<MeetingParticipantConnection>();
  useEffect(() => {
    if (!connection) return;
    const timer = setTimeout(() => setLasting(connection), 1_500);
    return () => {
      clearTimeout(timer);
      setLasting(undefined);
    };
  }, [connection]);
  if (!connection || lasting !== connection) return null;
  return (
    <div
      role="status"
      className="absolute inset-0 flex items-center justify-center gap-2 bg-inset/80 text-xs text-muted-foreground"
    >
      <Spinner aria-hidden="true" />
      {connection === "reconnecting" ? "Reconnecting…" : "Connecting…"}
    </div>
  );
}

function focusAction(name: string, focused: boolean, onToggle?: () => void) {
  if (!onToggle) return;
  return (
    <IconAction
      label={focused ? "Show everyone" : `Focus ${name}`}
      size="icon-xs"
      onClick={onToggle}
    >
      {focused ? <Grid2X2 /> : <Maximize2 />}
    </IconAction>
  );
}

function MeetingParticipantTile({
  participant,
  focused = false,
  onToggleFocus,
}: {
  participant: MeetingParticipantView;
  focused?: boolean;
  onToggleFocus?: () => void;
}) {
  const speaking = useParticipantSpeaking(
    participant.id,
    participant.microphoneEnabled,
    participant.speaking,
  );
  const view = speaking === participant.speaking ? participant : { ...participant, speaking };
  return (
    <StageTile
      data-meeting-participant={focused ? view.id : undefined}
      {...meetingParticipantAccessibility(view, "tile")}
      fill={focused}
      highlighted={view.microphoneEnabled !== false && Boolean(view.speaking)}
      hoverAction
      label={`${view.name}${view.local ? " (you)" : ""}${view.host ? " · Host" : ""}`}
      action={focusAction(view.name, focused, onToggleFocus)}
    >
      {view.video ? (
        <div className="absolute inset-0">{view.video}</div>
      ) : (
        <Avatar aria-hidden="true" size="stage">
          {view.image && <AvatarImage src={view.image} alt="" />}
          <AvatarFallback>{initials(view.name)}</AvatarFallback>
        </Avatar>
      )}
      {view.microphoneEnabled === false && (
        <span className="absolute top-2 right-2 flex size-6 items-center justify-center rounded-full bg-surface/85 text-muted-foreground">
          <MicOff aria-label="Microphone muted" className="size-3.5" />
        </span>
      )}
      <ParticipantConnectionStatus connection={view.connection} />
    </StageTile>
  );
}

function useStageRoster(
  allParticipants: MeetingParticipantView[],
  limit: number,
  focusedId: string | null,
) {
  const overflowing = allParticipants.length > limit;
  const { store: speakingStore, version: speakingVersion } = useSpeakingRosterVersion(overflowing);

  const nextStage = (previous: StageRoster) => {
    const rosterList =
      overflowing && speakingStore
        ? allParticipants.map((p) => ({
            ...p,
            speaking: p.microphoneEnabled === false ? false : speakingStore.get(p.id),
          }))
        : allParticipants;
    return {
      allParticipants,
      limit,
      focusedId,
      speakingVersion,
      roster: updateStageRoster(previous, rosterList, limit, focusedId),
    };
  };
  const [stage, setStage] = useState(() =>
    nextStage({ ids: [], selectedIds: new Set(), activity: {}, speaking: [] }),
  );
  const inputsChanged =
    stage.allParticipants !== allParticipants ||
    stage.limit !== limit ||
    stage.focusedId !== focusedId;
  if (inputsChanged || stage.speakingVersion !== speakingVersion) setStage(nextStage(stage.roster));

  const byId = new Map(allParticipants.map((p) => [p.id, p]));
  const participants = stage.roster.ids.flatMap((id) => {
    const p = byId.get(id);
    return p ? [p] : [];
  });
  return { participants, selectedIds: stage.roster.selectedIds };
}

const emptyParticipants: MeetingParticipantView[] = [];

export function MeetingStage(props: { participants?: MeetingParticipantView[] }) {
  const session = useOptionalMeetingSession();
  const allParticipants = props.participants ?? session?.participants ?? emptyParticipants;
  const screenShares = session?.screenShares;
  const onVisibleSharesChange = session?.onVisibleSharesChange;
  const onVisibleParticipantsChange = session?.onVisibleParticipantsChange;

  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0, gap: 0 });
  const sharing = Boolean(screenShares?.length);
  const { participants, selectedIds } = useStageRoster(
    allParticipants,
    stageLimit(bounds.width, sharing),
    focusedId,
  );
  const focused = participants.find((p) => p.id === focusedId);
  const participantIds = participants.map((p) => p.id).join(",");

  useEffect(() => {
    if (!viewport) return;
    const observer = new ResizeObserver(([e]) => {
      if (!e) return;
      setBounds({
        width: e.contentRect.width,
        height: e.contentRect.height,
        gap: Number.parseFloat(getComputedStyle(viewport).gap) || 0,
      });
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [viewport]);

  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  if (!participantIds && visibleIds.length) setVisibleIds([]);
  useEffect(() => {
    if (!viewport || !participantIds || !onVisibleParticipantsChange) return;
    const visible = new Map<Element, string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = e.target.getAttribute("data-meeting-participant");
          if (!id) continue;
          if (e.isIntersecting) visible.set(e.target, id);
          else visible.delete(e.target);
        }
        const ids = [...new Set(visible.values())].sort();
        setVisibleIds((prev) => (prev.join(",") === ids.join(",") ? prev : ids));
      },
      { root: viewport, threshold: 0.1 },
    );
    viewport.querySelectorAll("[data-meeting-participant]").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Re-observe replaced stage and filmstrip nodes when layout or participants change.
  }, [focusedId, onVisibleParticipantsChange, participantIds, sharing, viewport]);

  const layout = computeGridLayout(participants.length, bounds);
  const qualityPairs = visibleIds
    .filter((id) => selectedIds.has(id))
    .map((id) => `${id}:${cameraQuality(id, focused?.id ?? null, sharing, layout.tileWidth)}`)
    .join(",");
  useEffect(() => {
    const qualities: Record<string, CameraQuality> = {};
    for (const pair of qualityPairs ? qualityPairs.split(",") : []) {
      const [id, quality] = pair.split(":");
      if (id && (quality === "high" || quality === "low")) qualities[id] = quality;
    }
    onVisibleParticipantsChange?.(qualities);
  }, [qualityPairs, onVisibleParticipantsChange]);

  if (!participants.length) return <ContentNotice icon={Users} title="Connecting to the meeting" />;

  const staged = sharing || focused;
  const filmstrip = participants.filter((p) => sharing || p !== focused);
  const filmstripHeight = Math.min(bounds.height / 4, 128);
  const filmstripTileWidth = (Math.max(0, filmstripHeight - 4) * 16) / 9;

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
            {sharing ? (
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
                  onToggleFocus={() => setFocusedId(null)}
                />
              )
            )}
            {filmstrip.length > 0 && (
              <div
                role="group"
                aria-label="Meeting participants"
                className="flex h-(--meeting-filmstrip-height) min-h-0 shrink-0 gap-2 overflow-x-auto overflow-y-hidden pb-1"
                style={
                  { "--meeting-filmstrip-height": `${filmstripHeight}px` } satisfies LayoutStyle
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
                      } satisfies LayoutStyle
                    }
                  >
                    <MeetingParticipantTile
                      participant={participant}
                      onToggleFocus={sharing ? undefined : () => setFocusedId(participant.id)}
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
                } satisfies LayoutStyle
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
                      } satisfies LayoutStyle
                    }
                  >
                    <MeetingParticipantTile
                      participant={participant}
                      onToggleFocus={() => setFocusedId(participant.id)}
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
