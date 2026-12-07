import type { DesktopMeetingAlertAPI } from "@substrate/contracts/desktop/meeting-alert-ipc";
import type { MeetingRing } from "@substrate/contracts/meeting-rings";
import { pendingMeetingRings } from "@substrate/contracts/meetings/ring-clock";
import { conversationName } from "@substrate/contracts/messaging/conversations";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useSyncExternalStore } from "react";

import { cancelMeetingRing, createMeetingRing, respondMeetingRing } from "@/api/meetings/rings";
import { FloatingNotice } from "@/components/feedback/floating-notice";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import type { MeetingSoundController } from "@/components/meetings/sounds";
import type { MeetingOutputStatus } from "@/components/meetings/sounds/output-routing";
import { PersonAvatar } from "@/components/people/person-avatar";
import { Button } from "@/components/ui/button";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import type { Conversation } from "@/lib/messaging/conversations";
import { meetingRingInboxOptions, meetingRingListOptions } from "@/queries/meetings/rings";
import { useConversationMembers } from "@/queries/messaging/conversations/conversations";
import { conversationsQueryOptions, loadConversation } from "@/queries/messaging/options";
import { useRealtimeLive } from "@/queries/realtime/health";
import { cn } from "cn";
import { PhoneIncoming, PhoneOutgoing } from "lucide-react";
import { toast } from "sonner";

/** Rings while `ring` is pending, and stops when it ends. Incoming rings unlock audio first. */
function useRingSound(
  sounds: MeetingSoundController | undefined,
  ring: { id: string; expiresAt: string } | undefined,
  direction: "incoming" | "outgoing",
) {
  const ringId = ring?.id;
  const expiresAt = ring?.expiresAt;
  useEffect(() => {
    if (!sounds) return;
    if (!ringId || !expiresAt) {
      sounds.setRing(null);
      return;
    }
    if (direction === "incoming") void sounds.activate();
    sounds.setRing({ id: ringId, direction, expiresAt: Date.parse(expiresAt) });
  }, [direction, expiresAt, ringId, sounds]);
}

export function MeetingRingSoundNotice({
  sounds,
  className,
}: {
  sounds: MeetingSoundController;
  className?: string;
}) {
  const status = useSyncExternalStore(sounds.subscribe, sounds.getStatus);
  const output = useSyncExternalStore(sounds.subscribe, sounds.getOutputStatus);
  const outputIssues: Partial<Record<MeetingOutputStatus, string>> = {
    unavailable: "Call sound output is unavailable. Check your system sound settings.",
    unsupported: "Ring speaker selection is unavailable. Using the system default.",
    denied: "Ring speaker access was denied. Using the system default.",
    failed: "Your ring speaker is unavailable. Using the system default.",
  };
  const outputIssue = outputIssues[output];
  if (status === "disposed" || ((status === "ready" || status === "inactive") && !outputIssue))
    return null;
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-2 border-b bg-inset px-4 py-1 text-xs text-muted-foreground",
        className,
      )}
    >
      <span>
        {outputIssue ||
          (status === "unavailable"
            ? "Call sounds are unavailable on this device."
            : "Call sound is blocked. The incoming call is still shown above.")}
      </span>
      {status === "blocked" && (
        <Button
          variant="link"
          size="xs"
          onClick={() => {
            void sounds.activate();
          }}
        >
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
  const client = useQueryClient();
  // The loaded Messages list usually has the channel; otherwise read only that conversation.
  const listed = useQuery({ ...conversationsQueryOptions(organizationId), enabled: false });
  const fromList = listed.data?.find((item) => item.id === ring.conversationId);
  const selected = useQuery({
    ...conversationsQueryOptions(organizationId, ring.conversationId),
    enabled: !fromList,
  });
  const channel =
    fromList ??
    (selected.error ? undefined : selected.data?.find((item) => item.id === ring.conversationId));
  const respond = useMutation({
    mutationFn: async (response: "accepted" | "declined") => {
      await respondMeetingRing({ data: { organizationId, ringId: ring.id, response } });
      if (response !== "accepted") return;
      const conversation = await loadConversation(client, organizationId, ring.conversationId);
      if (!conversation) throw new Error("This channel is no longer available.");
      workspace?.openMeeting(organizationId, conversation, ring.threadId, ring.callId);
    },
    onSuccess: () => {
      workspace?.sounds.setRing(null);
      onResponded();
    },
    onError: (error) => toast.error(actionErrorMessage(error, "Couldn’t answer this call.")),
  });
  const sounds = workspace?.sounds;
  const callerName = ring.callerDisplayName;
  return (
    <FloatingNotice>
      <section
        role="region"
        aria-label="Incoming meeting call"
        className="flex min-w-0 flex-wrap items-center gap-3 px-4 py-3"
      >
        <PersonAvatar name={callerName} size="md" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-medium">
            <PhoneIncoming aria-hidden="true" className="size-4 shrink-0 text-primary" />
            <span className="truncate">{callerName} is calling</span>
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {channel ? conversationName(channel) : "Private channel"} · Private channel meeting
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={respond.isPending}
            onClick={() => respond.mutate("declined")}
          >
            Decline
          </Button>
          <Button
            size="sm"
            disabled={respond.isPending || !!workspace?.selection}
            onClick={() => {
              void sounds?.activate();
              respond.mutate("accepted");
            }}
          >
            Review and join
          </Button>
        </div>
      </section>
      {sounds && <MeetingRingSoundNotice sounds={sounds} className="border-t border-b-0" />}
    </FloatingNotice>
  );
}

export function MeetingRingInbox({ organizationId }: { organizationId: string }) {
  const workspace = useMeetingWorkspace();
  const live = useRealtimeLive(organizationId);
  const inbox = useQuery(meetingRingInboxOptions(organizationId, live));
  const rings = inbox.error ? [] : (inbox.data?.rings ?? []);
  // A ring ends at its expiry without a fetch: hide it then.
  const now = useExpiryTime(rings.map((item) => item.expiresAt));
  const ring = pendingMeetingRings(rings, now).at(0);
  useRingSound(workspace?.sounds, ring, "incoming");
  const ringId = ring?.id;
  useEffect(() => {
    const desktop: Window & { substrateMeetingAlert?: DesktopMeetingAlertAPI } = window;
    const bridge = desktop.substrateMeetingAlert;
    if (!bridge || !ringId) return;
    void bridge.setIncoming({ organizationId, ringId }).catch(() => {});
    return () => {
      void bridge.setIncoming(null).catch(() => {});
    };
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

export function MeetingCallingMembers({
  organizationId,
  conversation,
  callId,
  participantId,
  sounds,
  presentActorIds,
}: {
  organizationId: string;
  conversation: Conversation;
  callId: string;
  participantId: string;
  sounds: MeetingSoundController;
  presentActorIds: string[];
}) {
  const live = useRealtimeLive(organizationId);
  const rings = useQuery(meetingRingListOptions(organizationId, conversation.id, callId, live));
  // A ring ends at its expiry without a fetch: stop showing it then.
  const now = useExpiryTime(rings.data?.rings.map((ring) => ring.expiresAt));
  const pending = pendingMeetingRings(rings.data?.rings ?? [], now);
  const members = useConversationMembers(organizationId, conversation) ?? [];
  const targets = members.filter(
    (member) => member.type === "human" && !presentActorIds.includes(member.actorId),
  );
  const call = useMutation({
    mutationFn: async (requests: { targetActorId: string; requestId: string }[]) => {
      const results = await Promise.allSettled(
        requests.map((request) =>
          createMeetingRing({
            data: {
              organizationId,
              conversationId: conversation.id,
              callId,
              participantId,
              ...request,
            },
          }),
        ),
      );
      if (results.length && results.every((result) => result.status === "rejected"))
        throw new Error("No eligible channel members could be called.");
    },
    onError: (error) => toast.error(actionErrorMessage(error, "Couldn’t update the call.")),
    onSettled: () => {
      void rings.refetch();
    },
  });
  const cancel = useMutation({
    mutationFn: () =>
      Promise.all(
        pending.map((ring) => cancelMeetingRing({ data: { organizationId, ringId: ring.id } })),
      ),
    onSuccess: () => {
      sounds.setRing(null);
      void rings.refetch();
    },
    onError: (error) => toast.error(actionErrorMessage(error, "Couldn’t update the call.")),
  });
  useRingSound(sounds, pending[0], "outgoing");
  if (!targets.length && !pending.length) return null;
  // Sits inline in the room's fixed status row; its text truncates instead of wrapping.
  return (
    <div className="flex min-w-0 shrink items-center gap-2">
      <p role="status" className="hidden min-w-0 truncate text-xs text-muted-foreground md:block">
        {pending.length
          ? `Calling ${pending.length} ${pending.length === 1 ? "channel member" : "channel members"}…`
          : "Call people who already have channel access."}
      </p>
      {pending.length ? (
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          disabled={cancel.isPending}
          onClick={() => cancel.mutate()}
        >
          Cancel ringing
        </Button>
      ) : (
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          disabled={call.isPending || !targets.length}
          onClick={() => {
            void sounds.activate();
            call.mutate(
              targets.map((member) => ({
                targetActorId: member.actorId,
                requestId: crypto.randomUUID(),
              })),
            );
          }}
        >
          <PhoneOutgoing />
          Call channel members
        </Button>
      )}
    </div>
  );
}
