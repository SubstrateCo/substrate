import { useId } from "react";

import { navigateInboxRows } from "../inbox-navigation";
import type { Notification } from "../notification-item";
import { InboxUpdateRow } from "./inbox-update-row";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { formatDayLabel } from "@/lib/format/date";
import type { ResourceStatus } from "@/lib/resource-state";
import { Inbox } from "lucide-react";

export function InboxUpdates({
  items,
  state,
  unreadOnly,
  filtered,
  pending,
  onOpen,
  onRead,
  onShowAll,
  onRetry,
  paging,
}: {
  items: Notification[];
  state: ResourceStatus;
  unreadOnly: boolean;
  filtered: boolean;
  pending: boolean;
  onOpen: (id: string) => void;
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
  if (state === "error") return <ErrorState title="Couldn't load updates" onRetry={onRetry} />;
  let emptyTitle = "No updates yet";
  let emptyDescription = "Mentions, replies and assignments will appear here.";
  if (filtered) {
    emptyTitle = unreadOnly ? "You’re all caught up" : "No matching updates";
    emptyDescription = unreadOnly
      ? "Nothing new to read. Pending actions stay in Focus."
      : "Try another filter to see more activity.";
  }
  const days = new Map<string, Notification[]>();
  for (const item of items) {
    const day = formatDayLabel(item.createdAt);
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  return (
    <div className="grid w-full min-w-0 content-start gap-4">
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
        <section
          aria-label="Notification activity"
          className="grid min-w-0 gap-6"
          onKeyDown={navigateInboxRows}
        >
          {[...days].map(([day, rows]) => (
            <UpdateDay
              key={day}
              day={day}
              items={rows}
              pending={pending}
              onOpen={onOpen}
              onRead={onRead}
            />
          ))}
        </section>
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

function UpdateDay({
  day,
  items,
  pending,
  onOpen,
  onRead,
}: {
  day: string;
  items: Notification[];
  pending: boolean;
  onOpen: (id: string) => void;
  onRead: (id: string, read: boolean) => void;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="grid min-w-0 gap-1">
      <Heading level={2} variant="label" id={headingId} className="px-3">
        {day}
      </Heading>
      <ul aria-labelledby={headingId} className="grid min-w-0 gap-px">
        {items.map((item) => (
          <InboxUpdateRow
            key={item.id}
            item={item}
            onOpen={() => onOpen(item.id)}
            onRead={(read) => onRead(item.id, read)}
            pending={pending}
          />
        ))}
      </ul>
    </section>
  );
}
