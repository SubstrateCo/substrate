import { useMutation, useQueryClient } from "@tanstack/react-query";

import { clarifyRecipients } from "@/api/agent-work/work";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { Conversation } from "@/lib/messaging/conversations";
import { conversationWorkOptions } from "@/queries/agent-work/server";
import { MessageCircleQuestion } from "lucide-react";

export function RecipientClarification({
  messageId,
  conversation,
}: {
  messageId: string;
  conversation: Conversation;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const client = useQueryClient();
  const selection = useMutation({
    mutationFn: (actorIds: string[]) =>
      clarifyRecipients({ data: { messageId, organizationId, actorIds } }),
    onSettled: () =>
      client.invalidateQueries({
        queryKey: conversationWorkOptions(userId, organizationId, conversation.id).queryKey,
      }),
  });
  const agents = conversation.members.filter((member) => member.type === "agent");
  const choices = agents.map((agent) => {
    const owner = conversation.members.find(
      (member) => member.type === "human" && member.userId === agent.ownerUserId,
    );
    return {
      label: owner && owner.userId !== userId ? `${agent.name} (${owner.name})` : agent.name,
      ids: [agent.actorId],
    };
  });
  if (agents.length === 2)
    choices.push({ label: "Both", ids: agents.map((agent) => agent.actorId) });
  return (
    <div className="min-w-0 px-4 py-1 sm:pl-16">
      <InlineNotice
        icon={MessageCircleQuestion}
        error={
          selection.error &&
          actionErrorMessage(selection.error, "Couldn’t route this message. Try again.")
        }
        action={
          <div className="flex flex-wrap gap-2">
            {choices.map(({ label, ids }) => (
              <Button
                key={ids.join(":")}
                size="sm"
                variant="outline"
                disabled={selection.isPending}
                onClick={() => selection.mutate(ids)}
              >
                {label}
              </Button>
            ))}
            <Button
              size="sm"
              variant="ghost"
              disabled={selection.isPending}
              onClick={() => selection.mutate([])}
            >
              Nobody
            </Button>
          </div>
        }
      >
        Who should handle this?
      </InlineNotice>
    </div>
  );
}
