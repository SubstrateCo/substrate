import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { createPortal } from "react-dom";

import { RecordFollowAction } from "@/components/discussions/record-follow-action";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConversationLinks } from "@/components/links/conversation-links";
import { DiscussionPreview } from "@/components/messaging/messages/discussion-preview";
import { PanelAddAction } from "@/components/records/panel/panel-section";
import { PanelSection } from "@/components/records/panel/panel-section";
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
  const threadId = lookup.data?.threadId ?? null;
  const messages = useQuery({
    ...discussionPreviewOptions(organizationId, conversationId, threadId),
    enabled: visible,
  });
  const lookingUp = lookup.isPending;
  const start = () =>
    discussion.mutate(entityId, {
      onSuccess: ({ conversationId, threadId }) => {
        if (conversationId)
          void navigate(messageLink(organizationId, conversationId, threadId ?? undefined));
      },
      onError: (error) =>
        toast.error(actionErrorMessage(error, "Couldn’t open this discussion. Try again.")),
    });
  const canOpen = !!conversationId || !archived;
  const target = conversationId
    ? messageLink(organizationId, conversationId, threadId ?? undefined)
    : undefined;
  if (lookup.data?.unavailable)
    return (
      <PanelSection id="discussion" aria-label="Discussion" title="Discussion">
        <ContentNotice
          variant="inline"
          title="Main discussion unavailable"
          description="The original thread was removed or you no longer have access. This task keeps that discussion."
        />
      </PanelSection>
    );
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
              onClick={() => (conversationId ? void navigate(target!) : start())}
            >
              <MessageCircle aria-hidden="true" />
            </Button>
          </ActionTooltip>,
          panel.discussionBar,
        )}
      <DiscussionPreview
        conversationId={conversationId}
        threadId={threadId}
        messages={resourceState(messages).data ?? []}
        loading={lookingUp || (!!conversationId && messages.isPending)}
        error={lookup.error ?? messages.error}
        onRetry={() => void (lookup.error ? lookup.refetch() : messages.refetch())}
        add={
          canOpen &&
          (conversationId ? (
            <Button asChild variant="ghost" size="xs">
              <Link {...target!}>
                <MessageCircle aria-hidden="true" />
                {threadId ? "Open original thread" : "Start discussion"}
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
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {conversationId ? (
              <div className="-ml-2 flex w-fit shrink-0">
                <Button asChild variant="link" size="xs">
                  <Link {...target!}>
                    {threadId ? "View original thread" : "View full conversation"}
                    <ArrowUpRight aria-hidden="true" data-icon="inline-end" />
                  </Link>
                </Button>
              </div>
            ) : (
              !archived && (
                <div className="-mx-2 flex w-fit shrink-0">
                  <Button
                    role="link"
                    variant="link"
                    size="xs"
                    disabled={discussion.isPending || lookingUp}
                    onClick={start}
                  >
                    <MessageCircle aria-hidden="true" />
                    <span className="underline">View full conversation</span>
                    <ArrowUpRight aria-hidden="true" data-icon="inline-end" />
                  </Button>
                </div>
              )
            )}
            {conversationId && !threadId && !lookup.error && !messages.error && (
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
