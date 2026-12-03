import type { ReactNode } from "react";

import type { ConversationLinkSource } from "@/api/messaging/links";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/error-state";
import { LoadingState } from "@/components/feedback/loading-state";
import { StaleNotice } from "@/components/feedback/stale-notice";
import { LinkPreview } from "@/components/links/link-preview";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import type { ResourceStatus } from "@/lib/resource-state";
import { Link2 } from "lucide-react";

export function ConversationLinksView({
  state,
  items,
  hasOlder,
  onRetry,
  onMessage,
  pager,
}: {
  state: ResourceStatus;
  items: ConversationLinkSource[];
  hasOlder: boolean;
  onRetry: () => void;
  onMessage: (messageId: string) => void;
  pager: ReactNode;
}) {
  if (state === "loading") return <LoadingState label="Loading links" rows={3} />;
  if (state === "unavailable")
    return (
      <ContentNotice
        title="Links unavailable"
        description="This conversation was removed or you no longer have access."
      />
    );
  if (state === "error") return <ErrorState title="Couldn’t load links" onRetry={onRetry} />;
  return (
    <div className="space-y-4">
      {state === "stale" && <StaleNotice title="Links may be out of date." onRetry={onRetry} />}
      {!items.length && (
        <ContentNotice
          icon={Link2}
          title={hasOlder ? "No links in this page" : "No links found"}
          description={
            hasOlder
              ? "Check the next page for older messages."
              : "Links shared in messages and replies appear here."
          }
          variant="compact"
        />
      )}
      <ul className="space-y-4">
        {items.map((source) => (
          <li key={source.messageId} className="space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <span>{source.authorName}</span>
              <Timestamp value={source.createdAt} />
              <Button variant="ghost" size="xs" onClick={() => onMessage(source.messageId)}>
                {source.threadId ? "Jump to reply" : "Jump to message"}
              </Button>
            </div>
            {source.links.map((link) => (
              <LinkPreview key={link.href} link={link} />
            ))}
          </li>
        ))}
      </ul>
      {pager}
    </div>
  );
}
