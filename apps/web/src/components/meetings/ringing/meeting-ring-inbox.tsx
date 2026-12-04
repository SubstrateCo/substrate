import type { MeetingRing } from "@substrate/contracts/meeting-rings";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { respondMeetingRing } from "@/api/meetings/rings";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { MeetingIncomingNotice } from "@/components/meetings/ringing/meeting-incoming-notice";
import { MeetingRingSoundNotice } from "@/components/meetings/ringing/meeting-ring-sound-notice";
import { useIncomingCallAlert } from "@/components/meetings/ringing/use-incoming-call-alert";
import { useRingSound } from "@/components/meetings/ringing/use-ring-sound";
import { meetingRingInboxOptions } from "@/queries/meetings/rings";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { CircleAlert } from "lucide-react";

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
  const conversations = useQuery(conversationsQueryOptions(organizationId, ring.conversationId));
  const channel = conversations.error
    ? undefined
    : conversations.data?.find((item) => item.id === ring.conversationId);
  const respond = useMutation({
    mutationFn: async (response: "accepted" | "declined") => {
      await respondMeetingRing({ data: { organizationId, ringId: ring.id, response } });
      if (response !== "accepted") return;
      const channels = await client.query(
        conversationsQueryOptions(organizationId, ring.conversationId),
      );
      const conversation = channels.find((item) => item.id === ring.conversationId);
      if (!conversation) throw new Error("This channel is no longer available.");
      workspace?.openMeeting(organizationId, conversation, ring.threadId, ring.callId);
    },
    onSuccess: () => {
      workspace?.sounds.setRing(null);
      onResponded();
    },
  });
  const sounds = workspace?.sounds;
  return (
    <>
      <MeetingIncomingNotice
        callerName={ring.callerDisplayName}
        channelName={channel ? conversationName(channel) : "Private channel"}
        pending={respond.isPending}
        busy={!!workspace?.selection}
        onAccept={() => {
          void sounds?.activate();
          respond.mutate("accepted");
        }}
        onDecline={() => respond.mutate("declined")}
      />
      {sounds && <MeetingRingSoundNotice sounds={sounds} />}
      {respond.error && (
        <InlineNotice icon={CircleAlert} tone="warning">
          {actionErrorMessage(respond.error, "Couldn’t answer this call.")}
        </InlineNotice>
      )}
    </>
  );
}

export function MeetingRingInbox({ organizationId }: { organizationId: string }) {
  const workspace = useMeetingWorkspace();
  const inbox = useQuery(meetingRingInboxOptions(organizationId));
  const ring = inbox.error ? undefined : inbox.data?.rings.find((item) => item.state === "pending");
  useRingSound(workspace?.sounds, ring, "incoming");
  useIncomingCallAlert(organizationId, ring?.id);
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
