import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import type { MouseEvent } from "react";

import { notificationActor } from "./notification-actor";
import type { Notification } from "../notification-item";
import { notificationPresentation, showsNotification } from "../notification-presentation";
import { isAccessFailure } from "@/api/access-failure";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { ListBody } from "@/components/feedback/list-body";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Timestamp } from "@/components/time/timestamp";
import { Item, ItemContent, ItemMedia } from "@/components/ui/item";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { listPhase } from "@/lib/resource-state";
import { notificationGroupEventsOptions } from "@/queries/context/notifications/groups";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";

export function NotificationGroupEvents({
  groupKey,
  kinds,
  onOpen,
}: {
  groupKey: string;
  kinds?: string;
  onOpen: (item: Notification, event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const options = notificationGroupEventsOptions(organizationId, groupKey, kinds);
  const events = useInfiniteQuery(options);
  useFirstPageOnLeave(options.queryKey);
  const apps = useOrganizationApps();
  const items = (events.data?.pages ?? []).flatMap((page) =>
    page.items.filter((item) => showsNotification(item, apps.enabled)),
  );
  const retry = () =>
    void (events.isFetchNextPageError ? events.fetchNextPage() : events.refetch());
  return (
    <div className="flex flex-col gap-2">
      <ListBody
        phase={listPhase({ items, loading: events.isPending, error: events.error })}
        loading={<LoadingState label="Loading events" variant="compact" />}
        error={
          isAccessFailure(events.error) ? (
            <ContentNotice
              title="Events unavailable"
              description="You may no longer have access to this activity."
            />
          ) : (
            <ErrorState variant="compact" title="Couldn’t load events" onRetry={retry} />
          )
        }
        empty={
          <ContentNotice
            title="No events available"
            description="This activity is no longer available."
          />
        }
        stale={<StaleNotice title="Couldn’t load events" onRetry={retry} />}
      >
        {(rows) => (
          <>
            <ul aria-label="Group events" className="flex flex-col gap-px">
              {rows.map((item) => {
                const view = notificationPresentation(organizationId, item);
                return (
                  <li key={item.id}>
                    <Item size="xs" className="items-start">
                      <ItemMedia>
                        <ActorAvatar actor={notificationActor(view)} size="xs" />
                      </ItemMedia>
                      <ItemContent className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                          <span>{view.actorName}</span>
                          <Timestamp value={view.createdAt} format="relative" />
                        </div>
                        <Link
                          {...view.link}
                          onClick={(event) => onOpen(view, event)}
                          className="text-sm leading-relaxed wrap-anywhere underline-offset-4 hover:underline"
                        >
                          {view.excerpt || view.title}
                        </Link>
                      </ItemContent>
                    </Item>
                  </li>
                );
              })}
            </ul>
            {events.hasNextPage && (
              <PendingButton
                variant="ghost"
                size="sm"
                className="self-start"
                pending={events.isFetchingNextPage}
                onClick={() => {
                  if (!events.isFetching) void events.fetchNextPage();
                }}
              >
                Show older events
              </PendingButton>
            )}
          </>
        )}
      </ListBody>
    </div>
  );
}
