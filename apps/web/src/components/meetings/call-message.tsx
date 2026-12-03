import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import type { Message } from "@/api/messaging/requests";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { sameMeetingScope } from "@/components/meetings/meeting-scope";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { formatDuration } from "@/lib/agent-work/time";
import { messageLink } from "@/lib/navigation/record-links";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { Video } from "lucide-react";

export function CallMessage({
  message,
  onThread,
}: {
  message: Message & { meeting: NonNullable<Message["meeting"]> };
  onThread?: (id: string) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const workspace = useMeetingWorkspace();
  const client = useQueryClient();
  const navigate = useNavigate();
  const call = message.meeting;
  const selection = workspace?.selection;
  const busy =
    !!selection &&
    !sameMeetingScope(
      { ...selection, conversationId: selection.conversation.id },
      { organizationId, conversationId: message.conversationId, threadId: call.scopeThreadId },
    );
  const join = useMutation({
    mutationFn: async () => {
      const conversations = await client.query(
        conversationsQueryOptions(organizationId, message.conversationId),
      );
      const conversation = conversations.find((item) => item.id === message.conversationId);
      if (!conversation) throw new Error("This conversation is no longer available.");
      workspace?.openMeeting(organizationId, conversation, call.scopeThreadId, call.id);
    },
  });
  const openThread = () => {
    if (onThread) onThread(call.threadId);
    else void navigate(messageLink(organizationId, message.conversationId, call.threadId));
  };
  return (
    <section aria-label="Call">
      <Item variant="muted">
        <ItemMedia>
          <Video />
        </ItemMedia>
        <ItemContent>
          <ItemTitle>{call.endedAt ? "Call ended" : "Call in progress"}</ItemTitle>
          <ItemDescription>
            {call.participantCount} {call.participantCount === 1 ? "participant" : "participants"}
            {call.endedAt && (
              <>
                {" "}
                · Duration: {formatDuration(Date.parse(call.endedAt) - Date.parse(call.startedAt))}
              </>
            )}
          </ItemDescription>
        </ItemContent>
        <ItemActions>
          {!call.endedAt && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || join.isPending || !workspace}
              onClick={() => join.mutate()}
            >
              Join call
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={openThread}>
            Open thread
          </Button>
        </ItemActions>
      </Item>
      {join.error && (
        <p role="alert" className="text-sm text-destructive">
          {actionErrorMessage(join.error, "Couldn’t join this call.")}
        </p>
      )}
    </section>
  );
}
