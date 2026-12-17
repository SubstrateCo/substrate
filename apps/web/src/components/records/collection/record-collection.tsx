import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { RecordEditor } from "../changes/record-editor";
import {
  dealAmount,
  outcomeLabel,
  sectionLabels,
  singularLabels,
  type CrmKind,
} from "../record-kinds";
import { CrmResourceBoundary } from "../record-resource-state";
import type { RecordCollectionFilters } from "./record-collection-search";
import { CrmExport } from "./record-export";
import { RecordList, type CrmListRow } from "./record-list";
import type { getBoardDeals } from "@/api/crm/requests";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { FilterBar, type FilterField } from "@/components/filters";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { MobileSectionActions } from "@/components/layout/mobile-section-nav";
import { PageHeader } from "@/components/layout/page-header";
import {
  CollectionToolbar,
  PageBody,
  PageSection,
  useMobileSectionActions,
} from "@/components/layout/page-layout";
import {
  archivedFromFilterValue,
  recordFilterValue,
  type RecordFilterFieldId,
} from "@/components/records/collection/record-filters";
import { useCursorPages, type AppTablePagination } from "@/components/table";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { useMediaQuery } from "@/hooks/use-media-query";
import { directoryLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { crmSettingsOptions } from "@/queries/crm/options";
import { useActiveStages } from "@/queries/crm/stages";
import { collectionOptions } from "@/queries/records/collection";
import { useRecordMutation } from "@/queries/records/mutations";
import { Archive, Plus } from "lucide-react";

const pageSize = 100;

const recordFilterFields: FilterField<RecordFilterFieldId>[] = [
  {
    id: "records",
    label: "Records",
    icon: Archive,
    kind: "option",
    options: [
      { value: "active", label: "Active" },
      { value: "archived", label: "Archived" },
    ],
  },
];

export type RecordPipelineProps = {
  stages: ReturnType<typeof useActiveStages>["stages"];
  board: Awaited<ReturnType<typeof getBoardDeals>>;
  onCreate?: () => void;
};

export function RecordCollection({
  kind,
  filters: { search = "", archived = false, dealView: view = "pipeline" },
  onFiltersChange,
  renderPipeline,
  pipelineLoading,
}: {
  kind: CrmKind;
  filters: RecordCollectionFilters;
  onFiltersChange: (filters: RecordCollectionFilters) => void;
  renderPipeline?: (props: RecordPipelineProps) => ReactNode;
  pipelineLoading?: ReactNode;
}) {
  const mobile = useMediaQuery("(max-width: 767px)");
  const sectionActions = useMobileSectionActions();
  const { organizationId } = useWorkspaceScope();
  const debounced = useSearchDebounce(search, JSON.stringify([organizationId, kind, archived]));
  const [creating, setCreating] = useState(false);
  const pages = useCursorPages<string>();
  const navigate = useNavigate();
  const mutation = useRecordMutation(organizationId, kind);
  const askAgent = useAgentAction();
  const showPipeline = !!renderPipeline && kind === "deals" && view === "pipeline" && !archived;
  const query = useQuery({
    ...collectionOptions(
      organizationId,
      showPipeline ? "pipeline" : kind,
      debounced.query,
      archived,
      pages.cursor,
    ),
    enabled: !debounced.pending || (kind === "deals" && search === ""),
  });
  const { pipeline, stages } = useActiveStages(organizationId, kind === "deals");
  const settings = useQuery({ ...crmSettingsOptions(organizationId), enabled: kind === "deals" });
  const needed = kind === "deals" ? [pipeline, settings] : [];
  const pending = needed.some((dependency) => dependency.isPending);
  const error = needed.find((dependency) => dependency.error)?.error;
  const state = resourceState({
    data: pending ? undefined : query.data,
    error: query.error ?? error,
  });
  const board = Array.isArray(state.data) ? undefined : state.data;
  const rows: CrmListRow[] = Array.isArray(state.data)
    ? state.data.map((row) => {
        if ("contact" in row) {
          const { entityId, displayName, notes } = row.contact;
          return { entityId, name: displayName, description: notes };
        }
        if ("domain" in row)
          return { entityId: row.entityId, name: row.name, description: row.domain };
        return {
          entityId: row.entityId,
          name: row.title,
          description:
            row.outcome === "open"
              ? (stages.find((stage) => stage.id === row.stageId)?.name ?? "Open")
              : outcomeLabel(row.outcome),
          amount: row.amount == null ? "" : dealAmount(row.amount, row.currency ?? null),
        };
      })
    : [];
  const startCreating = () => {
    if (kind === "deals") {
      askAgent(
        {
          app: "crm",
          body: "Create a sales deal for me. Company or contact, amount, currency, stage and expected close date: ",
        },
        () => {
          mutation.reset();
          setCreating(true);
        },
      );
      return;
    }
    mutation.reset();
    setCreating(true);
  };
  const filtered = debounced.query !== "" || archived;
  const onCreate = pending || error ? undefined : startCreating;
  const pagination = collectionPagination(rows, pages);
  // The unfiltered empty state shows its own create action, so the header leaves its copy out.
  const loaded = state.status === "ready" && !query.isPlaceholderData;
  const shownCount = board?.deals.length ?? rows.length;
  const emptyStateCreates =
    loaded && shownCount === 0 && !filtered && search === "" && pages.pageIndex === 0;
  const actions = (
    <>
      <CrmExport kind={kind} archived={archived ? "archived" : "active"} search={debounced.query} />
      {!emptyStateCreates && (
        <Button size="sm" disabled={!onCreate} onClick={onCreate}>
          <Plus aria-hidden />
          New {singularLabels[kind]}
        </Button>
      )}
    </>
  );
  return (
    <PageBody scroll={showPipeline ? "content" : "page"}>
      {mobile && sectionActions ? (
        <>
          <div className="sr-only">
            <Heading level={1} variant="page">
              {sectionLabels[kind]}
            </Heading>
          </div>
          <MobileSectionActions>{actions}</MobileSectionActions>
        </>
      ) : (
        <PageHeader title={sectionLabels[kind]} actions={actions} />
      )}
      <PageSection>
        <CollectionToolbar
          search={{
            label: `Search ${kind}`,
            placeholder: `Search ${kind}`,
            value: search,
            onChange: (value) => {
              onFiltersChange({ search: value || undefined });
              pages.reset();
            },
          }}
          filters={
            <FilterBar
              fields={recordFilterFields}
              value={recordFilterValue(archived)}
              onValueChange={(value) => {
                const next = archivedFromFilterValue(value);
                if (next === archived) return;
                onFiltersChange({ archived: next || undefined });
                pages.reset();
              }}
            />
          }
          actions={
            renderPipeline && kind === "deals" ? (
              <SegmentedControl
                aria-label="Deal view"
                value={view}
                onValueChange={(next) =>
                  onFiltersChange({ dealView: next === "pipeline" ? undefined : next })
                }
                options={[
                  { value: "pipeline", label: "Pipeline" },
                  { value: "list", label: "List" },
                ]}
              />
            ) : undefined
          }
        />
        <CrmResourceBoundary
          noun={kind}
          state={state}
          onRetry={() => {
            void query.refetch();
            for (const dependency of needed) void dependency.refetch();
          }}
          loading={
            showPipeline ? (
              pipelineLoading
            ) : (
              <RecordList kind={kind} rows={[]} pagination={pagination} loading />
            )
          }
        >
          {() =>
            board && renderPipeline ? (
              renderPipeline({ stages, board, onCreate: filtered ? undefined : onCreate })
            ) : (
              <RecordList
                kind={kind}
                rows={rows}
                fetching={query.isFetching}
                pagination={pagination}
                filtered={filtered}
                onCreate={onCreate}
              />
            )
          }
        </CrmResourceBoundary>
      </PageSection>
      {creating && (
        <RecordEditor
          kind={kind}
          defaultCurrency={resourceState(settings).data?.defaultCurrency}
          pending={mutation.isPending}
          error={mutation.error}
          onClose={() => setCreating(false)}
          onSubmit={(write) =>
            mutation.mutate(write, {
              onSuccess: (result) => {
                setCreating(false);
                if ("entityId" in result)
                  void navigate(directoryLink(organizationId, kind, result.entityId));
              },
            })
          }
        />
      )}
    </PageBody>
  );
}

function collectionPagination(
  rows: CrmListRow[],
  pages: ReturnType<typeof useCursorPages<string>>,
) {
  return {
    mode: "server",
    pageIndex: pages.pageIndex,
    pageSize,
    hasNextPage: rows.length === pageSize,
    onPageChange: (pageIndex: number) => {
      const last = rows.at(-1);
      if (pageIndex < pages.pageIndex) pages.previous();
      else if (last) pages.next(last.entityId);
    },
  } satisfies AppTablePagination;
}
