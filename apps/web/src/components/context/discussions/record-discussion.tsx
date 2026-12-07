import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { RecordFollowAction } from "@/components/context/discussions/record-follow-action";
import { ConversationLinks } from "@/components/links/conversation-links";
import { DiscussionPreview } from "@/components/messaging/messages/discussion-preview";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { messageLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useRecordDiscussion } from "@/queries/context/link-mutations";
import { recordDiscussionOptions } from "@/queries/context/links";
import { messagesQueryOptions } from "@/queries/messaging/options";
import { ArrowUpRight, MessageCircle } from "lucide-react";
import { toast } from "sonner";

/**
 * A record's own discussion: its newest messages and a link to the full conversation, which opens
 * the discussion on first use. `conversationId` skips the lookup when the record's read has it.
 */
export function RecordDiscussion({
  entityId,
  visible = true,
  archived = false,
  conversationId: known,
}: {
  entityId: string;
  visible?: boolean;
  archived?: boolean;
  conversationId?: string | null;
}) {
  const { organizationId } = useWorkspaceScope();
  const discussion = useRecordDiscussion(organizationId);
  const navigate = useNavigate();
  const lookup = useQuery({
    ...recordDiscussionOptions(organizationId, entityId),
    enabled: visible && known === undefined,
  });
  const conversationId = known === undefined ? (lookup.data?.conversationId ?? null) : known;
  const messages = useQuery({
    ...messagesQueryOptions(organizationId, conversationId),
    enabled: visible,
  });
  return (
    <DiscussionPreview
      conversationId={conversationId}
      messages={resourceState(messages).data ?? []}
      loading={
        (known === undefined && lookup.isPending) || (!!conversationId && messages.isPending)
      }
      error={lookup.error ?? messages.error}
      onRetry={() => void (lookup.error ? lookup.refetch() : messages.refetch())}
      conversationLink={
        <div className="flex items-center gap-2">
          {conversationId ? (
            <Button asChild variant="link" size="xs" className="-ml-2 w-fit">
              <Link {...messageLink(organizationId, conversationId)}>
                View full conversation
                <ArrowUpRight aria-hidden="true" data-icon="inline-end" />
              </Link>
            </Button>
          ) : (
            !archived && (
              <Button
                role="link"
                variant="link"
                size="xs"
                className="-mx-2 w-fit"
                disabled={discussion.isPending || (known === undefined && lookup.isPending)}
                onClick={() =>
                  discussion.mutate(entityId, {
                    onSuccess: ({ conversationId }) =>
                      void navigate(messageLink(organizationId, conversationId)),
                    onError: (error) =>
                      toast.error(
                        actionErrorMessage(error, "Couldn’t open this discussion. Try again."),
                      ),
                  })
                }
              >
                <MessageCircle aria-hidden="true" />
                <span className="underline">View full conversation</span>
                <ArrowUpRight aria-hidden="true" data-icon="inline-end" />
              </Button>
            )
          )}
          {conversationId && !lookup.error && !messages.error && (
            <ConversationLinks
              conversationId={conversationId}
              onMessage={(messageId) =>
                void navigate(messageLink(organizationId, conversationId, messageId))
              }
            />
          )}
          {(conversationId || !archived) && (
            <RecordFollowAction
              organizationId={organizationId}
              entityId={entityId}
              visible={visible}
            />
          )}
        </div>
      }
    />
  );
}
