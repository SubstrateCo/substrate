import { useQuery, type QueryKey } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { RecordEditor } from "../changes/record-editor";
import { sectionLabels, singularLabels, type CrmKind } from "../record-kinds";
import { CrmResourceBoundary } from "../record-resource-state";
import type { RecordCollectionFilters } from "./record-collection-search";
import { CrmExport } from "./record-export";
import { RecordList, type CrmListRow } from "./record-list";
import { FilterBar, type FilterField } from "@/components/filters";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { MobileSectionActions } from "@/components/layout/mobile-section-nav";
import { PageHeader } from "@/components/layout/page-header";
import {
  PageBody,
  PageSection,
  PageToolbar,
  PageToolbarActions,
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
import { Input } from "@/components/ui/input";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { useMediaQuery } from "@/hooks/use-media-query";
import { directoryLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { companiesOptions, contactsOptions } from "@/queries/contacts/options";
import { dealsOptions, pipelineDealsOptions, crmSettingsOptions } from "@/queries/crm/options";
import { useActiveStages } from "@/queries/crm/stages";
import { keepPageWhileTurning } from "@/queries/pagination/page-turn";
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
  stages: ReturnType<typeof useCollectionQueries>["stages"];
  board: ReturnType<typeof useCollectionQueries>["boardDeals"]["data"];
  onCreate?: () => void;
};

function useCollectionQueries({
  organizationId,
  kind,
  search: { query: search, pending },
  archived,
  afterEntityId,
  board,
}: {
  organizationId: string;
  kind: CrmKind;
  search: ReturnType<typeof useSearchDebounce>;
  archived: boolean;
  afterEntityId: string | undefined;
  board: boolean;
}) {
  const scopedFilters = (section: CrmKind) =>
    kind === section
      ? ([search, archived, afterEntityId] as const)
      : (["", false, undefined] as const);
  const paged = <T extends { queryKey: QueryKey }>(options: T) => ({
    ...options,
    placeholderData: keepPageWhileTurning(options.queryKey),
  });
  const companies = useQuery({
    ...paged(companiesOptions(organizationId, ...scopedFilters("companies"))),
    enabled: !pending && kind === "companies",
  });
  const contacts = useQuery({
    ...paged(contactsOptions(organizationId, ...scopedFilters("contacts"))),
    enabled: !pending && kind === "contacts",
  });
  const deals = useQuery({
    ...paged(dealsOptions(organizationId, search, archived, afterEntityId)),
    enabled: kind === "deals" && !pending && !board,
  });
  const boardDeals = useQuery({
    ...pipelineDealsOptions(organizationId, search),
    enabled: kind === "deals" && !pending && board,
  });
  const { pipeline, stages } = useActiveStages(organizationId, kind === "deals");
  const settings = useQuery({ ...crmSettingsOptions(organizationId), enabled: kind === "deals" });
  return { companies, contacts, deals, boardDeals, pipeline, stages, settings };
}

function collectionRecords(
  kind: CrmKind,
  {
    companies,
    contacts,
    deals,
    pipeline,
    stages,
    settings,
  }: ReturnType<typeof useCollectionQueries>,
) {
  const companyState = resourceState(companies);
  const contactState = resourceState(contacts);
  const dealState = resourceState(deals);
  const companyRows = (companyState.data ?? []).map((row) => ({
    entityId: row.entityId,
    name: row.name,
    description: row.domain,
  }));
  const contactRows = (contactState.data ?? []).map(({ contact: row }) => ({
    entityId: row.entityId,
    name: row.displayName,
    description: row.notes,
  }));
  const dealRows = (dealState.data ?? []).map((row) => ({
    ...row,
    name: row.title,
    stageName: stages.find((stage) => stage.id === row.stageId)?.name,
  }));
  return {
    query: { companies, contacts, deals }[kind],
    state: { companies: companyState, contacts: contactState, deals: dealState }[kind],
    rows: { companies: companyRows, contacts: contactRows, deals: dealRows }[kind],
    stages,
    canCreate:
      kind !== "deals" ||
      (!pipeline.isPending && !pipeline.error && !settings.isPending && !settings.error),
  };
}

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
  const searchDebounce = useSearchDebounce(
    search,
    JSON.stringify([organizationId, kind, archived]),
  );
  const debounced = {
    ...searchDebounce,
    pending: searchDebounce.pending && (kind !== "deals" || search !== ""),
  };
  const [creating, setCreating] = useState(false);
  const pages = useCursorPages<string>();
  const navigate = useNavigate();
  const mutation = useRecordMutation(organizationId, kind);
  const showPipeline = !!renderPipeline && kind === "deals" && view === "pipeline" && !archived;
  const queries = useCollectionQueries({
    organizationId,
    kind,
    search: debounced,
    archived,
    afterEntityId: pages.cursor,
    board: showPipeline,
  });
  const records = collectionRecords(kind, queries);
  const boardState = resourceState(queries.boardDeals);
  const startCreating = () => {
    mutation.reset();
    setCreating(true);
  };
  const filtered = debounced.query !== "" || archived;
  const onCreate = records.canCreate ? startCreating : undefined;
  const pagination = collectionPagination(records.rows, pages);
  const shown = showPipeline
    ? {
        query: queries.boardDeals,
        state: boardState,
        loading: pipelineLoading,
        results: renderPipeline({
          stages: records.stages,
          board: boardState.data,
          onCreate: filtered ? undefined : onCreate,
        }),
      }
    : {
        query: records.query,
        state: records.state,
        loading: <RecordList kind={kind} rows={[]} pagination={pagination} loading />,
        results: (
          <RecordList
            kind={kind}
            rows={records.rows}
            fetching={records.query.isFetching}
            pagination={pagination}
            filtered={filtered}
            onCreate={onCreate}
          />
        ),
      };
  const needed = kind === "deals" ? [queries.pipeline, queries.settings] : [];
  const neededError = needed.find((query) => query.error)?.error ?? null;
  // The unfiltered empty state shows its own create action, so the header leaves its copy out.
  const loaded =
    shown.state.status === "ready" &&
    !shown.query.isPlaceholderData &&
    needed.every((query) => query.data !== undefined && !query.error);
  const shownCount = showPipeline ? boardState.data?.deals.length : records.rows.length;
  const emptyStateCreates =
    loaded && shownCount === 0 && !filtered && search === "" && pages.pageIndex === 0;
  const actions = (
    <RecordCollectionActions
      kind={kind}
      archived={archived}
      search={debounced.query}
      canCreate={records.canCreate}
      onCreate={startCreating}
      showCreate={!emptyStateCreates}
    />
  );
  return (
    <PageBody scroll={showPipeline ? "content" : "page"}>
      {mobile && sectionActions ? (
        <>
          <Heading level={1} variant="page" className="sr-only">
            {sectionLabels[kind]}
          </Heading>
          <MobileSectionActions>{actions}</MobileSectionActions>
        </>
      ) : (
        <RecordCollectionHeader kind={kind} actions={actions} />
      )}
      <PageSection>
        <PageToolbar>
          <Input
            type="search"
            aria-label={`Search ${kind}`}
            placeholder={`Search ${kind}`}
            className="min-w-0 flex-1 basis-32 sm:w-72 sm:flex-none sm:basis-auto"
            value={search}
            maxLength={200}
            onChange={(event) => {
              onFiltersChange({ search: event.target.value || undefined });
              pages.reset();
            }}
          />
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
          {renderPipeline && kind === "deals" && (
            <PageToolbarActions>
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
            </PageToolbarActions>
          )}
        </PageToolbar>
        <CrmResourceBoundary
          noun={kind}
          state={resourceState({
            data: needed.some((query) => query.isPending) ? undefined : shown.state.data,
            error: shown.state.error ?? neededError,
          })}
          onRetry={() => {
            void shown.query.refetch();
            for (const query of needed) void query.refetch();
          }}
          loading={shown.loading}
        >
          {() => shown.results}
        </CrmResourceBoundary>
      </PageSection>
      {creating && (
        <RecordEditor
          kind={kind}
          defaultCurrency={resourceState(queries.settings).data?.defaultCurrency}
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

function RecordCollectionHeader({ kind, actions }: { kind: CrmKind; actions: ReactNode }) {
  return <PageHeader title={sectionLabels[kind]} actions={actions} />;
}

function RecordCollectionActions({
  kind,
  archived,
  search,
  canCreate,
  onCreate,
  showCreate,
}: {
  kind: CrmKind;
  archived: boolean;
  search: string;
  canCreate: boolean;
  onCreate: () => void;
  showCreate: boolean;
}) {
  return (
    <>
      <CrmExport kind={kind} archived={archived ? "archived" : "active"} search={search} />
      {showCreate && (
        <Button size="sm" disabled={!canCreate} onClick={onCreate}>
          <Plus aria-hidden />
          New {singularLabels[kind]}
        </Button>
      )}
    </>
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
