import { orderActivity, recordActivityText } from "@substrate/contracts/activity";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { activityTime } from "./activity-time";
import { isAccessFailure } from "@/api/access-failure";
import { discussionConversationName } from "@/components/discussions/conversation-name";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { PanelList } from "@/components/records/panel/panel-list";
import { PanelSection } from "@/components/records/panel/panel-section";
import { useSectionOpen } from "@/components/records/panel/record-panel-context";
import { Item, ItemActions, ItemContent } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { actorIdentity } from "@/lib/actors/identity";
import { messageLink } from "@/lib/navigation/record-links";
import { listPhase, resourceState } from "@/lib/resource-state";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";
import { recordActivityOptions } from "@/queries/records/activity";
import { MessageCircle, Unlink } from "lucide-react";

export function RecordActivity({
  entityId,
  label = "Activity",
  visible = true,
}: {
  entityId: string;
  label?: string;
  visible?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const [expanded, setExpanded] = useState(false);
  const shown = useSectionOpen("activity") && visible;
  const options = recordActivityOptions(organizationId, entityId);
  const query = useInfiniteQuery({ ...options, enabled: shown });
  useFirstPageOnLeave(options.queryKey);
  const items = orderActivity(resourceState(query).data?.pages.flatMap((page) => page.items) ?? []);
  const conversations = useQuery({
    ...conversationsQueryOptions(organizationId),
    enabled: shown && items.some((item) => item.source),
  });
  return (
    <PanelSection
      id="activity"
      collapsible
      aria-label={label}
      title="Activity"
      count={items.length > 0 ? items.length : undefined}
    >
      <div className="min-w-0">
        {isAccessFailure(query.error) ? (
          <ContentNotice
            variant="compact"
            icon={Unlink}
            title="Activity unavailable"
            description="You may no longer have access to this record’s activity."
          />
        ) : (
          <ListBody
            phase={listPhase({ items, loading: shown && query.isPending, error: query.error })}
            loading={
              <div role="status">
                <span className="sr-only">Loading activity</span>
                <ul aria-hidden="true">
                  {[0, 1, 2].map((i) => (
                    <li key={i} className="-mx-2.5 w-auto">
                      <Item size="xs" wrap="never" alignment="start">
                        <ItemContent>
                          <span className="flex min-w-0 items-center gap-1.5">
                            <SkeletonText width="1.25rem" className="h-5 shrink-0 rounded-full" />
                            <SkeletonText width="12rem" />
                          </span>
                        </ItemContent>
                        <ItemActions>
                          <SkeletonText width="2rem" />
                        </ItemActions>
                      </Item>
                    </li>
                  ))}
                </ul>
              </div>
            }
            error={
              <ErrorState
                variant="compact"
                title="Couldn’t load activity"
                onRetry={() =>
                  void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())
                }
              />
            }
            empty={<ContentNotice variant="inline" title="No activity yet" />}
          >
            {(rows) => (
              <PanelList
                rows={rows}
                expanded={expanded}
                onExpandedChange={setExpanded}
                more={
                  query.hasNextPage && (
                    <div className="mt-2 flex">
                      <PendingButton
                        variant="outline"
                        size="sm"
                        pending={query.isFetchingNextPage}
                        disabled={query.isFetching}
                        onClick={() => {
                          if (!query.isFetching) void query.fetchNextPage();
                        }}
                      >
                        Load more activity
                      </PendingButton>
                    </div>
                  )
                }
              >
                {(visibleRows) => (
                  <ol aria-label="Activity, newest first">
                    {visibleRows.map((item) => {
                      const actor = actorIdentity({
                        type: item.actor.type,
                        name: item.actor.displayName,
                        image: item.actor.image,
                        avatar: item.actor.avatar,
                      });
                      const conversation =
                        item.source &&
                        conversations.data?.find((c) => c.id === item.source?.conversationId);
                      const time = activityTime(item.createdAt);
                      return (
                        <li key={item.id} className="-mx-2.5 w-auto">
                          <Item size="xs" wrap="never" alignment="start">
                            <ItemContent>
                              <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 sm:flex-nowrap">
                                <span className="flex max-w-full min-w-0 items-start gap-1.5 sm:items-center">
                                  <ActorAvatar actor={actor} size="xs" />
                                  <span className="min-w-0 font-medium wrap-anywhere sm:truncate">
                                    {actor.name}
                                  </span>
                                </span>
                                <span className="max-w-full wrap-anywhere text-muted-foreground sm:truncate">
                                  {recordActivityText(item)}
                                </span>
                                {item.source && (
                                  <Link
                                    {...messageLink(
                                      organizationId,
                                      item.source.conversationId,
                                      item.source.messageId,
                                    )}
                                    className="inline-flex max-w-full min-w-0 items-center gap-0.5 rounded-sm bg-muted px-1 font-medium outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring"
                                  >
                                    {conversation?.kind ? (
                                      <ConversationKindIcon
                                        kind={conversation.kind}
                                        private={conversation.private}
                                        className="size-3 shrink-0 text-muted-foreground"
                                      />
                                    ) : (
                                      <MessageCircle
                                        aria-hidden="true"
                                        className="size-3 shrink-0 text-muted-foreground"
                                      />
                                    )}
                                    <span className="truncate">
                                      {discussionConversationName({
                                        conversationName: item.source.conversationName,
                                        conversationKind: conversation?.kind,
                                      })}
                                    </span>
                                  </Link>
                                )}
                              </span>
                            </ItemContent>
                            <div className="shrink-0">
                              <ItemActions>
                                {time && (
                                  <time
                                    dateTime={time.iso}
                                    aria-label={time.full}
                                    title={time.full}
                                    className="text-xs whitespace-nowrap text-muted-foreground tabular-nums"
                                  >
                                    {time.label}
                                  </time>
                                )}
                              </ItemActions>
                            </div>
                          </Item>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </PanelList>
            )}
          </ListBody>
        )}
      </div>
    </PanelSection>
  );
}
