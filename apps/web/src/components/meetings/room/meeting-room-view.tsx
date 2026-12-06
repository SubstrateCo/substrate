import { useEffect, useState, type ComponentProps, type ReactNode } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { PageHeader } from "@/components/layout/page-header";
import { PageLayout, PageContent, PageAside } from "@/components/layout/page-layout";
import { MeetingStage } from "@/components/meetings/room/meeting-stage";
import { Button } from "@/components/ui/button";
import { useMediaQuery } from "@/hooks/use-media-query";
import {
  MessageSquareText,
  ArrowLeft,
  ArrowUpRight,
  Users,
  Video,
  X,
  CircleAlert,
  LogOut,
  Maximize2,
  Mic,
  MicOff,
  MonitorUp,
  Settings,
  VideoOff,
} from "lucide-react";

export type MeetingControlsProps = {
  microphoneEnabled: boolean;
  cameraEnabled: boolean;
  sharing: boolean;
  onMicrophone: () => void;
  onCamera: () => void;
  onShare: () => void;
  onDevices: () => void;
  onLeave: () => void;
};

function MeetingControls({
  microphoneEnabled,
  cameraEnabled,
  sharing,
  onMicrophone,
  onCamera,
  onShare,
  onDevices,
  onLeave,
}: MeetingControlsProps) {
  return (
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
        onClick={onMicrophone}
      >
        {microphoneEnabled ? <Mic /> : <MicOff />}
      </IconAction>
      <IconAction
        label={cameraEnabled ? "Turn camera off" : "Turn camera on"}
        variant={cameraEnabled ? "accent" : "outline"}
        size="icon"
        aria-pressed={cameraEnabled}
        onClick={onCamera}
      >
        {cameraEnabled ? <Video /> : <VideoOff />}
      </IconAction>
      <IconAction
        label={sharing ? "Stop sharing" : "Share screen"}
        variant={sharing ? "accent" : "outline"}
        size="icon"
        aria-pressed={sharing}
        onClick={onShare}
      >
        <MonitorUp />
      </IconAction>
      <IconAction label="Device settings" variant="outline" size="icon" onClick={onDevices}>
        <Settings />
      </IconAction>
      <Button className="ml-2" variant="destructive" onClick={onLeave}>
        <LogOut /> Leave
      </Button>
    </div>
  );
}

/**
 * A fixed-height row for call status, warnings and ringing. It is always present, so a status
 * change or a new warning never moves the stage below it. Long text truncates; the full text stays
 * in the accessible name and the tooltip.
 */
function MeetingStatusRow({
  participantCount,
  warning,
  action,
  children,
}: {
  participantCount: number;
  warning?: string | null;
  action?: ReactNode;
  children?: ReactNode;
}) {
  let status: ReactNode = null;
  if (warning)
    status = (
      <p role="alert" title={warning} className="flex min-w-0 items-center gap-2 text-xs">
        <CircleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />
        <span className="truncate">{warning}</span>
      </p>
    );
  else if (participantCount === 1)
    status = (
      <p role="status" className="flex min-w-0 items-baseline gap-2 text-xs">
        <span className="shrink-0 font-medium">You’re the first one here</span>
        <span className="truncate text-muted-foreground">
          Other channel members can join this meeting. Chat stays in the channel.
        </span>
      </p>
    );
  else if (participantCount > 1)
    status = (
      <p role="status" className="truncate text-xs text-muted-foreground">
        {participantCount} in meeting
      </p>
    );
  return (
    <div className="flex h-11 shrink-0 items-center gap-3 border-b px-4">
      <div className="min-w-0 flex-1">{status}</div>
      {action}
      {children}
    </div>
  );
}

export function MeetingPopoutView({
  title,
  status,
  controls,
  onReturn,
  ...stage
}: ComponentProps<typeof MeetingStage> & {
  title: string;
  status?: string | null;
  controls: MeetingControlsProps;
  onReturn: () => void;
}) {
  return (
    <section aria-label={`Meeting in ${title}`} className="flex h-screen min-w-0 flex-col">
      <PageHeader
        variant="pane"
        title={title}
        icon={<Video />}
        actions={
          <Button variant="outline" size="sm" onClick={onReturn}>
            <ArrowLeft /> Return to main window
          </Button>
        }
      />
      <MeetingStatusRow participantCount={stage.participants.length} warning={status} />
      <div className="flex min-h-0 flex-1 flex-col">
        <MeetingStage {...stage} />
      </div>
      <div className="shrink-0 border-t px-3 py-3">
        <MeetingControls {...controls} />
      </div>
    </section>
  );
}

export function MeetingCallBar({
  title,
  count,
  controls: { microphoneEnabled, cameraEnabled, sharing, onMicrophone, onCamera, onShare, onLeave },
  reconnecting,
  onOpen,
  onPopOut,
  poppedOut,
}: {
  title: string;
  count: number;
  controls: MeetingControlsProps;
  reconnecting: boolean;
  onOpen: () => void;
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
            onClick={onShare}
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

export function MeetingRoomView({
  title,
  connection,
  error,
  controls,
  chat,
  people,
  onMinimize,
  onPopOut,
  onRetry,
  notice,
  onStageVisibleChange,
  ...stage
}: ComponentProps<typeof MeetingStage> & {
  title: string;
  connection: "connecting" | "connected" | "reconnecting" | "error";
  error?: string | null;
  controls: MeetingControlsProps;
  chat: ReactNode;
  people: ReactNode;
  onMinimize: () => void;
  onPopOut: () => void;
  onRetry: () => void;
  notice?: ReactNode;
  onStageVisibleChange?: (visible: boolean) => void;
}) {
  const { participants } = stage;
  const [panel, setPanel] = useState<"chat" | "people" | null>(() =>
    window.matchMedia("(min-width: 1024px)").matches ? "chat" : null,
  );
  const desktop = useMediaQuery("(min-width: 1024px)");
  useEffect(() => {
    onStageVisibleChange?.(desktop || !panel);
  }, [desktop, onStageVisibleChange, panel]);
  return (
    <section
      aria-label={`Meeting in ${title}`}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface"
    >
      <PageHeader
        variant="pane"
        title={title}
        icon={<Video />}
        actions={
          <>
            <IconAction
              label="Meeting chat"
              aria-pressed={panel === "chat"}
              onClick={() => setPanel(panel === "chat" ? null : "chat")}
            >
              <MessageSquareText />
            </IconAction>
            <IconAction
              label={`Participants, ${participants.length}`}
              aria-pressed={panel === "people"}
              onClick={() => setPanel(panel === "people" ? null : "people")}
            >
              <Users />
            </IconAction>
            <IconAction label="Pop out call" onClick={onPopOut}>
              <ArrowUpRight />
            </IconAction>
            <Button variant="outline" size="sm" onClick={onMinimize}>
              <ArrowLeft /> Back to workspace
            </Button>
          </>
        }
      />
      <MeetingStatusRow
        participantCount={participants.length}
        warning={
          error ||
          (connection === "error" ? "Meeting media connection lost. Reconnect to try again." : null)
        }
        action={
          connection === "error" && (
            <Button variant="outline" size="sm" onClick={onRetry}>
              Reconnect
            </Button>
          )
        }
      >
        {notice}
      </MeetingStatusRow>
      <PageLayout id="meeting" aria-label="Meeting">
        <PageContent variant="pane" scroll="content">
          <MeetingStage {...stage} />
        </PageContent>
        {panel && (
          <PageAside aria-label={panel === "chat" ? "Meeting chat" : "Participants"}>
            <PageHeader
              variant="pane"
              title={panel === "chat" ? "Meeting chat" : `Participants (${participants.length})`}
              actions={
                <IconAction
                  label={panel === "chat" ? "Close meeting chat" : "Close participants"}
                  onClick={() => setPanel(null)}
                >
                  <X />
                </IconAction>
              }
            />
            {panel === "chat" ? chat : people}
          </PageAside>
        )}
      </PageLayout>
      <div className="shrink-0 border-t bg-surface px-3 py-3">
        <MeetingControls {...controls} />
      </div>
    </section>
  );
}
