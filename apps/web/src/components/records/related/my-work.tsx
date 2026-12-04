import { contextTargetTypes, type ContextTargetType } from "@substrate/contracts/context/input";
import { recordTypes, type RecordType } from "@substrate/contracts/records";

import { useInfiniteQuery } from "@tanstack/react-query";

import { RelatedRecords } from "./related-records";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { RecordSection } from "@/components/layout/record-section";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";
import { responsibleRecordsOptions } from "@/queries/records/responsible";

const responsibleKinds = contextTargetTypes.filter((kind) => {
  const record: RecordType = recordTypes[kind];
  return record.responsible !== undefined;
});

export function MyWork() {
  const apps = useOrganizationApps();
  return (
    <RecordSection aria-label="My work" title="Assigned to you">
      <div className="space-y-6">
        {responsibleKinds
          .filter((kind) => apps.entityEnabled(kind))
          .map((kind) => (
            <ResponsibleGroup key={kind} kind={kind} />
          ))}
      </div>
    </RecordSection>
  );
}

function ResponsibleGroup({ kind }: { kind: ContextTargetType }) {
  const { organizationId } = useWorkspaceScope();
  const options = responsibleRecordsOptions(organizationId, kind);
  const query = useInfiniteQuery(options);
  useFirstPageOnLeave(options.queryKey);
  const state = resourceState(query);
  const record: RecordType = recordTypes[kind];
  const items = state.data?.pages.flatMap((page) => page.items);
  const retry = () => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch());
  let body;
  if (state.status === "loading")
    body = <LoadingState label={`Loading your ${record.plural.toLowerCase()}`} variant="compact" />;
  else if (!items)
    body = (
      <ErrorState
        variant="inline"
        title="Couldn’t load your work"
        onRetry={state.status === "error" ? retry : undefined}
      />
    );
  else if (!items.length)
    body = (
      <ContentNotice variant="inline" title={`No ${record.plural.toLowerCase()} assigned to you`} />
    );
  else
    body = (
      <RelatedRecords
        records={items.map((item) => ({
          ...item,
          entityType: kind,
          archived: false,
          direction: "none",
          relation: record.responsible?.label ?? "Responsible",
        }))}
      />
    );
  return (
    <RecordSection title={record.plural} aria-label={`My ${record.plural.toLowerCase()}`}>
      {state.status === "stale" && (
        <StaleNotice title="Couldn’t refresh your work" onRetry={retry} />
      )}
      {body}
      {state.data && query.hasNextPage && (
        <PendingButton
          variant="outline"
          size="sm"
          pending={query.isFetching}
          onClick={() => {
            if (!query.isFetching) void query.fetchNextPage();
          }}
        >
          Show more {record.plural.toLowerCase()}
        </PendingButton>
      )}
    </RecordSection>
  );
}
