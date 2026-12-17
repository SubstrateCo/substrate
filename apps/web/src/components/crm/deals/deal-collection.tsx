import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import type { getBoardDeals } from "@/api/crm/requests";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import {
  RecordCollection,
  type CollectionFiltersProps,
} from "@/components/crm-records/collection/record-collection";
import { isPipelineView } from "@/components/crm-records/collection/record-collection-search";
import type { CrmListRow } from "@/components/crm-records/collection/record-list";
import { useRecordCollectionState } from "@/components/crm-records/collection/use-record-collection-state";
import { dealAmount, outcomeLabel } from "@/components/crm-records/record-kinds";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { resourceState } from "@/lib/resource-state";
import { crmSettingsOptions } from "@/queries/crm/options";
import { useActiveStages } from "@/queries/crm/stages";
import { collectionOptions } from "@/queries/records/collection";

export type DealPipelineProps = {
  stages: ReturnType<typeof useActiveStages>["stages"];
  board: Awaited<ReturnType<typeof getBoardDeals>>;
  onCreate?: () => void;
};

export function DealCollection({
  filters,
  onFiltersChange,
  renderPipeline,
  pipelineLoading,
}: CollectionFiltersProps & {
  renderPipeline: (props: DealPipelineProps) => ReactNode;
  pipelineLoading?: ReactNode;
}) {
  const collection = useRecordCollectionState("deals", filters);
  const { organizationId, debounced, pages } = collection;
  const { search = "", archived = false, dealView = "pipeline" } = filters;
  const showPipeline = isPipelineView(filters);
  const query = useQuery({
    ...collectionOptions(
      organizationId,
      showPipeline ? "pipeline" : "deals",
      debounced.query,
      archived,
      pages.cursor,
    ),
    enabled: !debounced.pending || search === "",
  });
  const { pipeline, stages } = useActiveStages(organizationId, true);
  const settings = useQuery(crmSettingsOptions(organizationId));
  const needed = [pipeline, settings];
  const pending = needed.some((dependency) => dependency.isPending);
  const error = needed.find((dependency) => dependency.error)?.error;
  const state = resourceState({
    data: pending ? undefined : query.data,
    error: query.error ?? error,
  });
  const board = Array.isArray(state.data) ? undefined : state.data;
  let rows: CrmListRow[] | undefined;
  if (Array.isArray(state.data)) {
    rows = state.data.flatMap((row) => {
      if (!("title" in row)) return [];
      return [
        {
          entityId: row.entityId,
          name: row.title,
          description:
            row.outcome === "open"
              ? (stages.find((stage) => stage.id === row.stageId)?.name ?? "Open")
              : outcomeLabel(row.outcome),
          amount: row.amount == null ? "" : dealAmount(row.amount, row.currency ?? null),
        },
      ];
    });
  } else if (state.data !== undefined) {
    rows = [];
  }
  const askAgent = useAgentAction();
  return (
    <RecordCollection
      kind="deals"
      filters={filters}
      onFiltersChange={onFiltersChange}
      collection={collection}
      state={resourceState({ data: rows, error: state.error })}
      fetching={query.isFetching}
      placeholder={query.isPlaceholderData}
      creationBlocked={pending || !!error}
      requestCreate={(create) =>
        askAgent(
          {
            app: "crm",
            body: "Create a sales deal for me. Company or contact, amount, currency, stage and expected close date: ",
          },
          create,
        )
      }
      defaultCurrency={resourceState(settings).data?.defaultCurrency}
      onRetry={() => {
        void query.refetch();
        for (const dependency of needed) void dependency.refetch();
      }}
      toolbarActions={
        <SegmentedControl
          aria-label="Deal view"
          value={dealView}
          onValueChange={(next) =>
            onFiltersChange({ dealView: next === "pipeline" ? undefined : next })
          }
          options={[
            { value: "pipeline", label: "Pipeline" },
            { value: "list", label: "List" },
          ]}
        />
      }
      renderResults={board ? (onCreate) => renderPipeline({ stages, board, onCreate }) : undefined}
      loading={showPipeline ? pipelineLoading : undefined}
      resultCount={board?.deals.length}
    />
  );
}
