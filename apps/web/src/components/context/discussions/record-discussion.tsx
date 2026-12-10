import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { createPortal } from "react-dom";

import { RecordFollowAction } from "@/components/context/discussions/record-follow-action";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { ConversationLinks } from "@/components/links/conversation-links";
import { DiscussionPreview } from "@/components/messaging/messages/discussion-preview";
import { PanelAddAction } from "@/components/records/panel/panel-section";
import { useRecordPanel } from "@/components/records/panel/record-panel-context";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { messageLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useRecordDiscussion } from "@/queries/context/link-mutations";
import { recordDiscussionOptions } from "@/queries/context/links";
import { discussionPreviewOptions } from "@/queries/messaging/options";
import { ArrowUpRight, MessageCircle } from "lucide-react";
import { toast } from "sonner";

/**
 * A record's own discussion: its newest messages and a link to the full conversation, which opens
 * the discussion on first use.
 */
export function RecordDiscussion({
  entityId,
  visible = true,
  archived = false,
}: {
  entityId: string;
  visible?: boolean;
  archived?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const panel = useRecordPanel();
  const discussion = useRecordDiscussion(organizationId);
  const navigate = useNavigate();
  const lookup = useQuery({
    ...recordDiscussionOptions(organizationId, entityId),
    enabled: visible,
  });
  const conversationId = lookup.data?.conversationId ?? null;
  const messages = useQuery({
    ...discussionPreviewOptions(organizationId, conversationId),
    enabled: visible,
  });
  const lookingUp = lookup.isPending;
  // The first use creates the record's discussion, then opens it.
  const start = () =>
    discussion.mutate(entityId, {
      onSuccess: ({ conversationId }) => void navigate(messageLink(organizationId, conversationId)),
      onError: (error) =>
        toast.error(actionErrorMessage(error, "Couldn’t open this discussion. Try again.")),
    });
  const canOpen = !!conversationId || !archived;
  return (
    <>
      {canOpen &&
        panel?.type === "task" &&
        panel.discussionBar &&
        createPortal(
          <ActionTooltip label={conversationId ? "Open discussion" : "Start discussion"}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={conversationId ? "Open discussion" : "Start discussion"}
              disabled={discussion.isPending || lookingUp}
              onClick={() =>
                conversationId
                  ? void navigate(messageLink(organizationId, conversationId))
                  : start()
              }
            >
              <MessageCircle aria-hidden="true" />
            </Button>
          </ActionTooltip>,
          panel.discussionBar,
        )}
      <DiscussionPreview
        conversationId={conversationId}
        messages={resourceState(messages).data ?? []}
        loading={lookingUp || (!!conversationId && messages.isPending)}
        error={lookup.error ?? messages.error}
        onRetry={() => void (lookup.error ? lookup.refetch() : messages.refetch())}
        add={
          canOpen &&
          (conversationId ? (
            <Button asChild variant="ghost" size="xs">
              <Link {...messageLink(organizationId, conversationId)}>
                <MessageCircle aria-hidden="true" />
                Start discussion
              </Link>
            </Button>
          ) : (
            <PanelAddAction
              role="link"
              label="Start discussion"
              icon={<MessageCircle aria-hidden="true" />}
              disabled={discussion.isPending || lookingUp}
              onClick={start}
            />
          ))
        }
        tools={
          canOpen && (
            <RecordFollowAction
              organizationId={organizationId}
              entityId={entityId}
              visible={visible}
            />
          )
        }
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
                  disabled={discussion.isPending || lookingUp}
                  onClick={start}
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
            {canOpen && (
              <RecordFollowAction
                organizationId={organizationId}
                entityId={entityId}
                visible={visible}
              />
            )}
          </div>
        }
      />
    </>
  );
}
