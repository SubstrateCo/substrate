import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import type { Message } from "@/api/messaging/requests";
import { ReferencedMessageBody } from "@/components/context/references/referenced-message-body";
import { pageMessageContext } from "@/components/context/references/use-message-references";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { messageAuthor, messageAuthorName } from "@/components/messaging/messages/message-author";
import { DeletedMessageBody } from "@/components/messaging/messages/message-placeholders";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { PanelSection } from "@/components/records/panel/panel-section";
import { Timestamp } from "@/components/time/timestamp";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { listPhase } from "@/lib/resource-state";
import { messageContextIds, messagePageOptions } from "@/queries/context/links";

const previewLimit = 5;

export function DiscussionPreview({
  conversationId,
  messages,
  loading,
  error,
  onRetry,
  conversationLink,
  add,
  tools,
  threadId,
}: {
  conversationId: string | null;
  messages: Message[];
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  conversationLink: ReactNode;
  /** What a record panel offers instead of the section while the discussion has no messages. */
  add?: ReactNode;
  tools?: ReactNode;
  threadId?: string | null;
}) {
  const { organizationId } = useWorkspaceScope();
  const latest = messages
    .filter((message) =>
      threadId ? message.id === threadId || message.threadId === threadId : !message.threadId,
    )
    .slice(-previewLimit);
  // References resolve in their message's context, as in the conversation itself.
  const context = useQuery(
    messagePageOptions(
      organizationId,
      conversationId ?? "",
      conversationId ? messageContextIds(latest) : [],
    ),
  );
  return (
    <PanelSection
      id="discussion"
      empty={!loading && !error && latest.length === 0}
      add={add}
      tools={tools}
      aria-label="Discussion"
      title="Discussion"
      count={latest.length || undefined}
    >
      <ListBody
        phase={listPhase({ items: latest, loading, error })}
        loading={<LoadingState label="Loading discussion" variant="inline" />}
        error={<ErrorState variant="compact" title="Couldn’t load discussion" onRetry={onRetry} />}
        empty={<ContentNotice variant="inline" title="No messages yet" />}
      >
        {() => (
          <ol className="space-y-4">
            {latest.map((message) => (
              <li key={message.id} className="flex min-w-0 gap-2">
                <ActorAvatar actor={messageAuthor(message)} className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate text-xs font-medium">
                      {messageAuthorName(message)}
                    </span>
                    <Timestamp
                      value={message.createdAt}
                      className="shrink-0 text-xs text-muted-foreground"
                    />
                  </div>
                  {message.deletedAt ? (
                    <DeletedMessageBody />
                  ) : (
                    <div className="line-clamp-3 max-h-16 overflow-hidden wrap-anywhere">
                      <ReferencedMessageBody
                        linkPreviews={false}
                        context={pageMessageContext(context, message.id)}
                        body={
                          message.body || (message.attachments.length ? "Shared an attachment" : "")
                        }
                      />
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </ListBody>
      {conversationLink}
    </PanelSection>
  );
}
