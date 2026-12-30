import { useInfiniteQuery } from "@tanstack/react-query";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { IntentLink } from "@/components/links/intent-link";
import { entityKinds } from "@/components/records/entity-kinds";
import { searchResultItems } from "@/components/search/results/search-items";
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { resourceState } from "@/lib/resource-state";
import { searchPagesOptions } from "@/queries/context/search";

export function LabelResults({
  organizationId,
  labelId,
}: {
  organizationId: string;
  labelId: string;
}) {
  const apps = useOrganizationApps();
  const results = useInfiniteQuery({
    ...searchPagesOptions({ organizationId, kind: "all", query: "", labelIds: [labelId] }),
    enabled: apps.ready,
  });
  if (apps.error)
    return (
      <ErrorState variant="compact" title="Couldn’t load workspace apps" onRetry={apps.retry} />
    );
  if (!apps.ready || results.isPending) return <Spinner aria-label="Loading labeled records" />;
  const items = searchResultItems(
    resourceState(results).data?.pages.flat() ?? [],
    organizationId,
    apps,
  );
  return (
    <section aria-label="Labeled records" aria-busy={results.isFetching}>
      {results.error && (
        <ErrorState
          variant="compact"
          title="Couldn’t load labeled records"
          onRetry={() =>
            void (results.isFetchNextPageError ? results.fetchNextPage() : results.refetch())
          }
        />
      )}
      {!results.error && !items.length && !results.hasNextPage && (
        <ContentNotice variant="inline" title="No tasks or files with this label." />
      )}
      <ul>
        {items.map((item) => {
          if (item.kind !== "task" && item.kind !== "file") return null;
          const { icon: Icon, label } = entityKinds[item.kind];
          return (
            <li key={item.id}>
              <Item asChild size="xs" wrap="never">
                <IntentLink {...item.link} intent={item.intent}>
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <ItemContent>
                    <ItemTitle>{item.title}</ItemTitle>
                    <ItemDescription>
                      {label}
                      {item.archived && " · Archived"}
                    </ItemDescription>
                  </ItemContent>
                </IntentLink>
              </Item>
            </li>
          );
        })}
      </ul>
      {results.hasNextPage && (
        <PendingButton
          variant="ghost"
          size="sm"
          pending={results.isFetchingNextPage}
          disabled={results.isFetching}
          onClick={() => void results.fetchNextPage()}
        >
          Show more
        </PendingButton>
      )}
    </section>
  );
}
