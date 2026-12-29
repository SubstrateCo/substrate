import type { DesktopMeetingAlertAPI } from "@substrate/contracts/desktop/meeting-alert-ipc";
import { readResult } from "@substrate/contracts/http-result";
import type { MeetingRing } from "@substrate/contracts/meetings";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useMutation, useQuery } from "@tanstack/react-query";

import { useEffect, useRef, useSyncExternalStore } from "react";

import { api } from "@/api/client";
import { FloatingNotice } from "@/components/feedback/floating-notice";
import { sameMeetingScope } from "@/components/meetings/conversation/meeting-scope";
import { logMeeting } from "@/components/meetings/diagnostics";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { MeetingCallBanner } from "@/components/meetings/ringing/meeting-call-banner";
import { useRingSound } from "@/components/meetings/ringing/use-ring-sound";
import type { MeetingSoundController } from "@/components/meetings/sounds";
import type { MeetingOutputStatus } from "@/components/meetings/sounds/output-routing";
import { openMeetingWindowChannel } from "@/components/meetings/window/meeting-window-channel";
import { Button } from "@/components/ui/button";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import { meetingRingInboxOptions, pendingMeetingRings } from "@/queries/meetings/rings";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { useRealtimeLive } from "@/queries/realtime/health";
import { cn } from "cn";
import { PhoneIncoming } from "lucide-react";

const outputIssues: Partial<Record<MeetingOutputStatus, string>> = {
  unavailable: "Call sound output is unavailable. Check your system sound settings.",
  unsupported: "Ring speaker selection is unavailable. Using the system default.",
  denied: "Ring speaker access was denied. Using the system default.",
  failed: "Your ring speaker is unavailable. Using the system default.",
};

export function MeetingRingSoundNotice({
  sounds,
  className,
}: {
  sounds: MeetingSoundController;
  className?: string;
}) {
  const status = useSyncExternalStore(sounds.subscribe, sounds.getStatus);
  const output = useSyncExternalStore(sounds.subscribe, sounds.getOutputStatus);
  const outputIssue = outputIssues[output];
  const healthy = status === "ready" || status === "inactive";
  if (status === "disposed" || (healthy && !outputIssue)) return null;
  const fallback =
    status === "unavailable"
      ? "Call sounds are unavailable on this device."
      : "Call sound is blocked. The incoming call is still shown above.";
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-2 border-b bg-inset px-4 py-1 text-xs text-muted-foreground",
        className,
      )}
    >
      <span>{outputIssue || fallback}</span>
      {status === "blocked" && (
        <Button variant="link" size="xs" onClick={() => void sounds.activate()}>
          Enable call sound
        </Button>
      )}
    </div>
  );
}

function PendingMeetingRing({
  organizationId,
  ring,
  onResponded,
}: {
  organizationId: string;
  ring: MeetingRing;
  onResponded: () => void;
}) {
  const workspace = useMeetingWorkspace();
  const attemptedOpen = useRef(false);
  const cancelAnswer = useRef<() => void>(undefined);
  useEffect(() => {
    logMeeting("banner-shown", { callId: ring.callId, ringId: ring.id });
    return () => {
      if (cancelAnswer.current)
        logMeeting("answer-cancelled", {
          callId: ring.callId,
          ringId: ring.id,
          reason: "unmounted",
        });
      cancelAnswer.current?.();
    };
  }, [ring.callId, ring.id]);
  const listed = useQuery({ ...conversationsQueryOptions(organizationId), enabled: false });
  const fromList = listed.data?.find((item) => item.id === ring.conversationId);
  const selected = useQuery({
    ...conversationsQueryOptions(organizationId, ring.conversationId),
    enabled: !fromList,
  });
  const channel =
    fromList ??
    (selected.error ? undefined : selected.data?.find((item) => item.id === ring.conversationId));
  useEffect(() => {
    if (!workspace || workspace.selection || !channel) return;
    if (attemptedOpen.current) return;
    attemptedOpen.current = true;
    workspace.openMeeting(organizationId, channel, ring.threadId, ring.callId, undefined, ring.id);
  }, [channel, organizationId, ring.callId, ring.id, ring.threadId, workspace]);
  const respond = useMutation({
    meta: { errorMessage: "Couldn’t decline this call." },
    mutationFn: () =>
      readResult(
        api.meetings.rings.respond.$post({
          json: { organizationId, ringId: ring.id, response: "declined" },
        }),
      ),
    onSuccess: onResponded,
  });
  const answer = () => {
    logMeeting("banner-answer-click", {
      callId: ring.callId,
      ringId: ring.id,
      hasWorkspace: !!workspace,
      hasChannel: !!channel,
    });
    if (!workspace || !channel) return;
    void workspace.sounds.activate();
    if (cancelAnswer.current)
      logMeeting("answer-cancelled", {
        callId: ring.callId,
        ringId: ring.id,
        reason: "replaced",
      });
    cancelAnswer.current?.();
    const { userId } = workspace;
    const { callId } = ring;
    const bridge = openMeetingWindowChannel((message) => {
      if (message.type === "closed") {
        logMeeting("answer-cancelled", {
          callId,
          ringId: ring.id,
          windowId: message.windowId,
          reason: "window-closed",
        });
        bridge.close();
        cancelAnswer.current = undefined;
      }
      if (message.type === "preview-ready")
        logMeeting("answer-ready", {
          callId,
          ringId: ring.id,
          matchingUser: message.userId === userId,
          matchingCall: message.callId === callId,
        });
      const ready =
        message.type === "preview-ready" && message.userId === userId && message.callId === callId;
      if (!ready) return;
      bridge.post({ type: "answer", userId, callId });
      logMeeting("answer-sent", { callId, ringId: ring.id });
      bridge.close();
      cancelAnswer.current = undefined;
    });
    cancelAnswer.current = bridge.close;
    workspace.openMeeting(organizationId, channel, ring.threadId, callId);
    bridge.post({ type: "query" });
  };
  const inOtherMeeting =
    !!workspace?.selection &&
    !sameMeetingScope(workspace.selection, {
      organizationId,
      conversationId: ring.conversationId,
      threadId: ring.threadId,
    });
  const hasWorkspace = !!workspace;
  const hasChannel = !!channel;
  const hasSelection = !!workspace?.selection;
  useEffect(() => {
    logMeeting("banner-state", {
      callId: ring.callId,
      ringId: ring.id,
      hasWorkspace,
      hasChannel,
      hasSelection,
      matchingScope: !inOtherMeeting,
      pending: respond.isPending,
    });
  }, [
    hasChannel,
    hasSelection,
    hasWorkspace,
    inOtherMeeting,
    respond.isPending,
    ring.callId,
    ring.id,
  ]);
  return (
    <FloatingNotice>
      <MeetingCallBanner
        variant="card"
        ariaLabel="Incoming meeting call"
        avatarName={ring.callerDisplayName}
        icon={<PhoneIncoming aria-hidden="true" className="size-4 shrink-0 text-primary" />}
        title={`${ring.callerDisplayName} is calling`}
        detail={`${channel ? conversationName(channel) : "Private channel"} · Private channel meeting`}
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={respond.isPending}
              onClick={() =>
                respond.mutate(undefined, { onSuccess: () => workspace?.sounds.setRing(null) })
              }
            >
              Decline
            </Button>
            <Button
              size="sm"
              disabled={respond.isPending || !workspace || !channel || inOtherMeeting}
              onPointerDown={() =>
                logMeeting("banner-pointer-down", { callId: ring.callId, ringId: ring.id })
              }
              onClick={answer}
            >
              Answer
            </Button>
          </>
        }
      />
      {workspace?.sounds && (
        <MeetingRingSoundNotice sounds={workspace.sounds} className="border-t border-b-0" />
      )}
    </FloatingNotice>
  );
}

export function MeetingRingInbox({ organizationId }: { organizationId: string }) {
  const workspace = useMeetingWorkspace();
  const live = useRealtimeLive(organizationId);
  const inbox = useQuery(meetingRingInboxOptions(organizationId, live));
  const rings = inbox.error ? [] : (inbox.data?.rings ?? []);
  const now = useExpiryTime(rings.map((item) => item.expiresAt));
  const ring = pendingMeetingRings(rings, now).at(0);
  useRingSound(workspace?.sounds, ring, "incoming");
  const ringId = ring?.id;
  useEffect(() => {
    const desktop: Window & { substrateMeetingAlert?: DesktopMeetingAlertAPI } = window;
    const bridge = desktop.substrateMeetingAlert;
    if (!bridge || !ringId) return;
    void bridge.setIncoming({ organizationId, ringId }).catch(() => {});
    return () => void bridge.setIncoming(null).catch(() => {});
  }, [organizationId, ringId]);
  if (!ring) return null;
  return (
    <PendingMeetingRing
      key={ring.id}
      organizationId={organizationId}
      ring={ring}
      onResponded={() => void inbox.refetch()}
    />
  );
}
