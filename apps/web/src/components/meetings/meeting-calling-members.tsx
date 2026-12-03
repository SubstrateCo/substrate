import { useMutation, useQuery } from "@tanstack/react-query";

import { useEffect } from "react";

import { cancelMeetingRing, createMeetingRing } from "@/api/meetings/rings";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { Button } from "@/components/ui/button";
import type { Conversation } from "@/lib/messaging/conversations";
import { meetingRingListOptions } from "@/queries/meetings/rings";
import { CircleAlert, PhoneOutgoing } from "lucide-react";

export function MeetingCallingMembers({
  organizationId,
  conversation,
  callId,
  participantId,
  presentActorIds,
}: {
  organizationId: string;
  conversation: Conversation;
  callId: string;
  participantId: string;
  presentActorIds: string[];
}) {
  const workspace = useMeetingWorkspace();
  const rings = useQuery(meetingRingListOptions(organizationId, conversation.id, callId));
  const pending = rings.data?.rings.filter((ring) => ring.state === "pending") ?? [];
  const targets = conversation.members.filter(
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
      workspace?.sounds.setRing(null);
      void rings.refetch();
    },
  });
  const ringingId = pending[0]?.id;
  const expiresAt = pending[0]?.expiresAt;
  const sounds = workspace?.sounds;
  const error = call.error || cancel.error;
  useEffect(() => {
    if (!sounds) return;
    if (!ringingId || !expiresAt) {
      sounds.setRing(null);
      return;
    }
    sounds.setRing({ id: ringingId, direction: "outgoing", expiresAt: Date.parse(expiresAt) });
  }, [expiresAt, ringingId, sounds]);
  if (!targets.length && !pending.length) return null;
  return (
    <div className="shrink-0 border-b px-4 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-xs text-muted-foreground">
          {pending.length
            ? `Calling ${pending.length} ${pending.length === 1 ? "channel member" : "channel members"}…`
            : "Call people who already have channel access."}
        </p>
        {pending.length ? (
          <Button
            variant="outline"
            size="sm"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            Cancel ringing
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={call.isPending || !targets.length}
            onClick={() => {
              void sounds?.activate();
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
      {error && (
        <InlineNotice icon={CircleAlert} tone="warning">
          {actionErrorMessage(error, "Couldn’t update the call.")}
        </InlineNotice>
      )}
    </div>
  );
}
