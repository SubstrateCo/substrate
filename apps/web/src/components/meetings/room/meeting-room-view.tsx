import { useEffect, useState, type ReactNode } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { PageHeader } from "@/components/layout/page-header";
import { PageLayout, PageContent, PageAside } from "@/components/layout/page-layout";
import { MeetingControls } from "@/components/meetings/room/meeting-controls";
import { MeetingStage } from "@/components/meetings/room/meeting-stage";
import type {
  MeetingControlsProps,
  MeetingParticipantView,
} from "@/components/meetings/room/meeting-view-types";
import { Button } from "@/components/ui/button";
import { useMediaQuery } from "@/hooks/use-media-query";
import {
  MessageSquareText,
  ArrowLeft,
  ArrowUpRight,
  Users,
  WifiOff,
  Video,
  X,
  CircleAlert,
} from "lucide-react";

export function MeetingRoomView({
  title,
  participants,
  screenShare,
  connection,
  error,
  controls,
  chat,
  people,
  onMinimize,
  onPopOut,
  onRetry,
  notice,
  onVisibleParticipantsChange,
  onStageVisibleChange,
}: {
  title: string;
  participants: MeetingParticipantView[];
  screenShare?: { name: string; content: ReactNode };
  connection: "connecting" | "connected" | "reconnecting" | "error";
  error?: string | null;
  controls: MeetingControlsProps;
  chat: ReactNode;
  people: ReactNode;
  onMinimize: () => void;
  onPopOut: () => void;
  onRetry: () => void;
  notice?: ReactNode;
  onVisibleParticipantsChange?: (
    ids: string[],
    qualities: Record<string, import("../media/types").CameraQuality>,
  ) => void;
  onStageVisibleChange?: (visible: boolean) => void;
}) {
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
      {notice}
      {connection !== "connected" && (
        <div className="shrink-0 px-4 pt-3">
          <InlineNotice
            icon={WifiOff}
            tone={connection === "error" ? "warning" : "neutral"}
            action={
              connection === "error" && (
                <Button variant="outline" size="sm" onClick={onRetry}>
                  Reconnect
                </Button>
              )
            }
          >
            {error ||
              (connection === "connecting"
                ? "Connecting to the meeting…"
                : "Reconnecting… Your microphone and camera settings are preserved.")}
          </InlineNotice>
        </div>
      )}
      {connection === "connected" && error && (
        <div className="shrink-0 px-4 pt-3">
          <InlineNotice icon={CircleAlert} tone="warning">
            {error}
          </InlineNotice>
        </div>
      )}
      <PageLayout id="meeting" aria-label="Meeting">
        <PageContent variant="pane" scroll="content">
          <MeetingStage
            participants={participants}
            screenShare={screenShare}
            onVisibleParticipantsChange={onVisibleParticipantsChange}
          />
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
