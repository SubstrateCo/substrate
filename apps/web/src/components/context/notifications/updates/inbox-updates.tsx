import { navigateInboxRows } from "../inbox-navigation";
import { InboxUpdateRow } from "./inbox-update-row";
import type { Notification } from "../notification-item";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { Button } from "@/components/ui/button";
import type { ResourceStatus } from "@/lib/resource-state";
import { Inbox } from "lucide-react";

export function InboxUpdates({
  items,
  state,
  unreadOnly,
  filtered,
  selectedId,
  pending,
  onSelect,
  onRead,
  onShowAll,
  onRetry,
  paging,
}: {
  items: Notification[];
  state: ResourceStatus;
  unreadOnly: boolean;
  filtered: boolean;
  selectedId?: string;
  pending: boolean;
  onSelect: (id: string) => void;
  onRead: (id: string, read: boolean) => void;
  onShowAll: () => void;
  onRetry: () => void;
  paging: { hasMore: boolean; loading: boolean; onMore: () => void };
}) {
  if (state === "loading") return <LoadingState label="Loading updates" variant="compact" />;
  if (state === "unavailable")
    return (
      <ErrorState
        title="Updates unavailable"
        description="Check that you still have access to this workspace."
      />
    );
  if (state === "error") return <ErrorState title="Couldn’t load updates" onRetry={onRetry} />;
  let emptyTitle = "No updates yet";
  let emptyDescription = "Mentions, replies and assignments will appear here.";
  if (filtered) {
    emptyTitle = unreadOnly ? "You’re all caught up" : "No matching updates";
    emptyDescription = unreadOnly
      ? "Nothing new to read. Pending actions stay in Focus."
      : "Try another filter to see more activity.";
  }
  return (
    <div className="mx-auto grid w-full max-w-3xl content-start gap-4">
      {state === "stale" && <StaleNotice title="Updates may be out of date." onRetry={onRetry} />}
      {!items.length ? (
        <ContentNotice
          icon={Inbox}
          title={emptyTitle}
          description={emptyDescription}
          action={
            filtered && (
              <Button variant="outline" size="sm" onClick={onShowAll}>
                Show all updates
              </Button>
            )
          }
        />
      ) : (
        <ul
          aria-label="Notification activity"
          className="grid min-w-0 gap-px"
          onKeyDown={navigateInboxRows}
        >
          {items.map((item) => (
            <InboxUpdateRow
              key={item.id}
              item={item}
              selected={item.id === selectedId}
              onSelect={() => onSelect(item.id)}
              onRead={(read) => onRead(item.id, read)}
              pending={pending}
            />
          ))}
        </ul>
      )}
      {paging.hasMore && (
        <PendingButton
          variant="ghost"
          size="sm"
          className="justify-self-center"
          pending={paging.loading}
          onClick={paging.onMore}
        >
          Show older
        </PendingButton>
      )}
    </div>
  );
}
