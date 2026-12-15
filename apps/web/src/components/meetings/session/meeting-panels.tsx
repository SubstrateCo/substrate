import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { ConversationAgentWork } from "@/components/agent-work/conversation/conversation-agent-work";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { meetingParticipantAccessibility } from "@/components/meetings/room/meeting-accessibility";
import type { MeetingParticipantView } from "@/components/meetings/room/meeting-stage";
import { ThreadPane } from "@/components/messaging/threads/thread-pane";
import { PersonAvatar } from "@/components/people/person-avatar";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
  ItemMedia,
} from "@/components/ui/item";
import type { Conversation } from "@/lib/messaging/conversations";
import { messageLink } from "@/lib/navigation/record-links";
import { messageTargetOptions } from "@/queries/context/links";
import { MicOff, UserMinus } from "lucide-react";

export function MeetingParticipants({
  participants,
  canModerate,
  pending,
  error,
  onRemove,
  absent,
}: {
  participants: MeetingParticipantView[];
  canModerate: boolean;
  pending: boolean;
  error?: string | null;
  onRemove: (id: string) => void;
  /** Members who are not in the call, shown below the participants. */
  absent?: ReactNode;
}) {
  const [removing, setRemoving] = useState<MeetingParticipantView | null>(null);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <ul aria-label="Participants">
          {participants.map((participant) => (
            <Item key={participant.id} asChild size="xs">
              <li {...meetingParticipantAccessibility(participant, "list")}>
                <ItemMedia>
                  <PersonAvatar name={participant.name} image={participant.image} size="md" />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>
                    {participant.name}
                    {participant.local && " (you)"}
                  </ItemTitle>
                  <ItemDescription>
                    {[participant.host ? "Host" : undefined, participant.organizationName]
                      .filter(Boolean)
                      .join(" · ")}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  {participant.microphoneEnabled === false && (
                    <MicOff
                      aria-label="Microphone muted"
                      className="size-3.5 text-muted-foreground"
                    />
                  )}
                  {canModerate && !participant.local && (
                    <IconAction
                      label={`Remove ${participant.name}`}
                      variant="destructive-ghost"
                      disabled={pending}
                      onClick={() => setRemoving(participant)}
                    >
                      <UserMinus />
                    </IconAction>
                  )}
                </ItemActions>
              </li>
            </Item>
          ))}
        </ul>
        {absent}
      </div>
      {removing && participants.some((participant) => participant.id === removing.id) && (
        <ConfirmDialog
          destructive
          title={`Remove ${removing.name}?`}
          description="This removes them from the current meeting, not from the channel."
          confirmLabel="Remove participant"
          pending={pending}
          error={error}
          onConfirm={() => onRemove(removing.id)}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

export function MeetingEndAction({
  pending,
  error,
  onEnd,
}: {
  pending: boolean;
  error?: string | null;
  onEnd: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-label="End meeting for everyone"
        disabled={pending}
        onClick={() => setConfirming(true)}
      >
        End meeting
      </Button>
      {confirming && (
        <ConfirmDialog
          destructive
          title="End meeting for everyone?"
          description="Everyone will be disconnected. Channel messages will remain available."
          confirmLabel="End meeting"
          pending={pending}
          error={error}
          onConfirm={onEnd}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

export function MeetingThreadChat({
  organizationId,
  conversation,
  threadId,
}: {
  organizationId: string;
  conversation: Conversation;
  threadId: string;
}) {
  const target = useQuery(messageTargetOptions(organizationId, conversation.id, threadId));
  const navigate = useNavigate();
  const link = messageLink(organizationId, conversation.id, threadId);
  if (target.error)
    return (
      <ErrorState
        variant="compact"
        title="Call thread unavailable"
        onRetry={() => void target.refetch()}
      />
    );
  return (
    <ConversationAgentWork
      conversation={conversation}
      onTranscript={(turnId) => void navigate({ ...link, search: { ...link.search, turnId } })}
    >
      <ThreadPane
        conversationId={conversation.id}
        threadId={threadId}
        root={target.data?.root}
        contextMessageIds={[]}
        canPost={conversation.canPost}
      />
    </ConversationAgentWork>
  );
}
