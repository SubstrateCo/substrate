import type { MeetingJoinResult } from "@substrate/contracts/meetings";

import { useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { MeetingMediaController, createMeetingMediaSignaling } from "@/components/meetings/media";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { MeetingSession } from "@/components/meetings/session/meeting-session";
import type { Conversation } from "@/lib/messaging/conversations";
import { queryKeys } from "@/queries/keys";

export function MeetingWorkspaceSurface() {
  const workspace = useMeetingWorkspace();
  if (!workspace?.selection) return null;
  return (
    <ConnectedMeeting
      userId={workspace.userId}
      key={`${workspace.selection.organizationId}:${workspace.selection.conversation.id}:${workspace.selection.threadId ?? ""}`}
      {...workspace.selection}
      expanded={workspace.expanded}
      onExpanded={workspace.setExpanded}
      onClose={workspace.closeMeeting}
    />
  );
}

function ConnectedMeeting({
  userId,
  organizationId,
  conversation,
  threadId,
  callId: expectedCallId,
  expanded,
  onExpanded,
  onClose,
}: {
  userId: string;
  organizationId: string;
  conversation: Conversation;
  threadId?: string;
  callId?: string;
  expanded: boolean;
  onExpanded: (expanded: boolean) => void;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [runtime] = useState(() => {
    const controller = new MeetingMediaController();
    return {
      controller,
      bind: (result: MeetingJoinResult) => {
        const callId = result.snapshot.call?.id;
        if (!callId) throw new Error("The meeting ended before you could join.");
        const signaling = createMeetingMediaSignaling(
          {
            organizationId,
            conversationId: conversation.id,
            callId,
            participantId: result.participantId,
            threadId,
          },
          (snapshot) => {
            controller.setParticipantCount(snapshot.call?.participants.length ?? 1);
            client.setQueryData(
              queryKeys.meeting(organizationId, conversation.id, threadId),
              snapshot,
            );
          },
        );
        controller.setParticipantCount(result.snapshot.call?.participants.length ?? 1);
        void controller.attachSignaling(signaling, result.iceServers);
      },
    };
  });
  return (
    <MeetingSession
      userId={userId}
      organizationId={organizationId}
      conversation={conversation}
      threadId={threadId}
      expectedCallId={expectedCallId}
      controller={runtime.controller}
      onJoined={runtime.bind}
      expanded={expanded}
      onExpanded={onExpanded}
      onClose={onClose}
    />
  );
}
