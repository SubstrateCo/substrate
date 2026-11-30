import { contextTargetTypes, type ContextTargetType } from "@substrate/contracts/context/input";
import { recordTypes, type RecordType } from "@substrate/contracts/records";

import { useInfiniteQuery } from "@tanstack/react-query";

import { RelatedRecords } from "./related-records";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/error-state";
import { LoadingState } from "@/components/feedback/loading-state";
import { PendingButton } from "@/components/feedback/pending-button";
import { StaleNotice } from "@/components/feedback/stale-notice";
import { RecordSection } from "@/components/layout/record-section";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useOrganizationApps } from "@/components/workspace/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useFirstPageOnLeave } from "@/queries/first-page";
import { responsibleRecordsOptions } from "@/queries/records/responsible";
import { ChevronDown } from "lucide-react";

const responsibleKinds = contextTargetTypes.filter((kind) => {
  const record: RecordType = recordTypes[kind];
  return record.responsible !== undefined;
});

export function MyWork() {
  const apps = useOrganizationApps();
  return (
    <Collapsible asChild>
      <RecordSection
        aria-label="My work"
        title={
          <CollapsibleTrigger asChild>
            <Button variant="disclosure" size="xs" className="-ml-2">
              My work
              <ChevronDown aria-hidden="true" />
            </Button>
          </CollapsibleTrigger>
        }
      >
        <CollapsibleContent>
          <div className="space-y-6">
            {responsibleKinds
              .filter((kind) => apps.entityEnabled(kind))
              .map((kind) => (
                <ResponsibleGroup key={kind} kind={kind} />
              ))}
          </div>
        </CollapsibleContent>
      </RecordSection>
    </Collapsible>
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
