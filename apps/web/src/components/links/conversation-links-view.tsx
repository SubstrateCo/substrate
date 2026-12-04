import type { ReactNode } from "react";

import type { ConversationLinkSource } from "@/api/messaging/links";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { LinkPreview } from "@/components/links/link-preview";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import type { ResourceStatus } from "@/lib/resource-state";
import { Link2 } from "lucide-react";

export function ConversationLinksView({
  state,
  items,
  onRetry,
  onMessage,
  pager,
}: {
  state: ResourceStatus;
  items: ConversationLinkSource[];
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
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {state === "stale" && <StaleNotice title="Links may be out of date." onRetry={onRetry} />}
      {!items.length && (
        <ContentNotice
          icon={Link2}
          title="No shared links yet"
          description="Links shared in messages and replies appear here."
        />
      )}
      <ul className="space-y-4 empty:hidden">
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
      {items.length > 0 && pager}
    </div>
  );
}
