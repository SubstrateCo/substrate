import { useEffect, useState, type ComponentProps, type ReactNode } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { PageHeader } from "@/components/layout/page-header";
import { PageLayout, PageContent, PageAside } from "@/components/layout/page-layout";
import type { MeetingActiveConnectionState } from "@/components/meetings/media/types";
import type { MeetingSessionAccessibility } from "@/components/meetings/room/meeting-accessibility";
import { MeetingStage } from "@/components/meetings/room/meeting-stage";
import { Button } from "@/components/ui/button";
import { useMediaQuery } from "@/hooks/use-media-query";
import {
  MessageSquareText,
  Users,
  Video,
  X,
  CircleAlert,
  LogOut,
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

export function MeetingControls({
  microphoneEnabled,
  cameraEnabled,
  sharing,
  onMicrophone,
  onCamera,
  onShare,
  onDevices,
  onLeave,
  preview = false,
  pending = false,
}: MeetingControlsProps & { preview?: boolean; pending?: boolean }) {
  return (
    <div
      role="group"
      aria-label={preview ? "Preview controls" : "Meeting controls"}
      className={
        preview
          ? "absolute inset-x-0 bottom-4 flex justify-center gap-2"
          : "flex flex-wrap items-center justify-center gap-2"
      }
    >
      <IconAction
        label={microphoneEnabled ? "Mute microphone" : "Unmute microphone"}
        variant={!preview && microphoneEnabled ? "accent" : "outline"}
        disabled={pending}
        size="icon"
        aria-pressed={microphoneEnabled}
        onClick={onMicrophone}
      >
        {microphoneEnabled ? <Mic /> : <MicOff />}
      </IconAction>
      <IconAction
        label={cameraEnabled ? "Turn camera off" : "Turn camera on"}
        variant={!preview && cameraEnabled ? "accent" : "outline"}
        disabled={pending}
        size="icon"
        aria-pressed={cameraEnabled}
        onClick={onCamera}
      >
        {cameraEnabled ? <Video /> : <VideoOff />}
      </IconAction>
      {!preview && (
        <IconAction
          label={sharing ? "Stop sharing" : "Share screen"}
          variant={sharing ? "accent" : "outline"}
          size="icon"
          aria-pressed={sharing}
          onClick={onShare}
        >
          <MonitorUp />
        </IconAction>
      )}
      <IconAction
        label="Device settings"
        variant="outline"
        size="icon"
        disabled={pending}
        onClick={onDevices}
      >
        <Settings />
      </IconAction>
      {!preview && (
        <span className="ml-2 flex shrink-0">
          <Button variant="destructive" onClick={onLeave}>
            <LogOut /> Leave
          </Button>
        </span>
      )}
    </div>
  );
}

/**
 * A fixed-height row for warnings and the call's waiting or calling status. It hides when it has
 * nothing to show. Long text truncates; the full text stays in the accessible name and the tooltip.
 */
function MeetingStatusRow({
  warning,
  action,
  children,
}: {
  warning?: string | null;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex h-11 shrink-0 items-center justify-end gap-3 border-b px-4 empty:hidden">
      {warning && (
        <p role="alert" title={warning} className="flex min-w-0 flex-1 items-center gap-2 text-xs">
          <CircleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />
          <span className="truncate">{warning}</span>
        </p>
      )}
      {action}
      {children}
    </div>
  );
}

export function MeetingRoomView({
  title,
  timer,
  connection,
  error,
  controls,
  chat,
  people,
  endAction,
  onRetry,
  notice,
  onStageVisibleChange,
  retryMedia = false,
  accessibility,
  ...stage
}: ComponentProps<typeof MeetingStage> & {
  title: string;
  timer?: ReactNode;
  connection: MeetingActiveConnectionState;
  error?: string | null;
  controls: MeetingControlsProps;
  chat: ReactNode;
  people: ReactNode;
  endAction?: ReactNode;
  onRetry: () => void;
  notice?: ReactNode;
  onStageVisibleChange?: (visible: boolean) => void;
  retryMedia?: boolean;
  accessibility: MeetingSessionAccessibility;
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
      {...accessibility}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface"
    >
      <PageHeader
        variant="pane"
        title={title}
        icon={<Video className="size-4 shrink-0" />}
        actions={
          <>
            {timer}
            <IconAction
              label="Meeting chat"
              aria-pressed={panel === "chat"}
              onClick={() => setPanel(panel === "chat" ? null : "chat")}
            >
              <MessageSquareText />
            </IconAction>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Participants, ${participants.length}`}
              aria-pressed={panel === "people"}
              onClick={() => setPanel(panel === "people" ? null : "people")}
            >
              <Users />
            </Button>
          </>
        }
      />
      <MeetingStatusRow
        warning={
          error ||
          (connection === "error" ? "Meeting media connection lost. Reconnect to try again." : null)
        }
        action={
          (connection === "error" || retryMedia) && (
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
                // The header toggle opens and closes chat.
                panel === "people" && (
                  <IconAction label="Close participants" onClick={() => setPanel(null)}>
                    <X />
                  </IconAction>
                )
              }
            />
            {panel === "chat" ? chat : people}
          </PageAside>
        )}
      </PageLayout>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-surface px-3 py-3 md:grid md:grid-cols-3">
        <div className="mx-auto md:col-start-2">
          <MeetingControls {...controls} />
        </div>
        {endAction && <div className="ml-auto justify-self-end">{endAction}</div>}
      </div>
    </section>
  );
}
