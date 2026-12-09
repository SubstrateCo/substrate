import type { PresenceCall } from "@substrate/contracts/presence";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { useActorCalls, useActorPresence } from "@/components/presence/use-presence";
import { callLabel } from "@/lib/presence/call-label";
import { loadConversation } from "@/queries/messaging/options";
import { presenceCallOptions } from "@/queries/presence/call";
import { Video } from "lucide-react";
import { toast } from "sonner";

type CallPlace = NonNullable<Extract<PresenceCall, { inCall: true }>["call"]>;

/**
 * Where a person's call is, on their card, with Join when the viewer may join it. Presence says
 * whether they are in a call; the place is read only then.
 */
export function PersonCall({
  organizationId,
  actorId,
}: {
  organizationId: string;
  actorId: string;
}) {
  useActorPresence([actorId], "foreground");
  const inCall = !!useActorCalls([actorId])[actorId];
  const place = useQuery({ ...presenceCallOptions(organizationId, actorId), enabled: inCall });
  const workspace = useMeetingWorkspace();
  const client = useQueryClient();
  const join = useMutation({
    mutationFn: async (call: CallPlace) => {
      const conversation = await loadConversation(client, organizationId, call.conversationId);
      if (!conversation) throw new Error("This conversation is no longer available.");
      workspace?.openMeeting(organizationId, conversation, call.threadId ?? undefined, call.callId);
    },
    onError: (error) => toast.error(actionErrorMessage(error, "Couldn’t join this call.")),
  });
  if (!inCall) return null;
  const call = place.data?.inCall ? place.data.call : null;
  return (
    <p className="flex min-w-0 items-center gap-2 text-xs">
      <Video aria-hidden="true" className="size-3.5 shrink-0 text-success" />
      <span className="min-w-0 flex-1 truncate">{callLabel(call)}</span>
      {call && workspace && (
        <PendingButton
          size="xs"
          variant="outline"
          pending={join.isPending}
          disabled={!!workspace.selection}
          onClick={() => join.mutate(call)}
        >
          Join
        </PendingButton>
      )}
    </p>
  );
}
