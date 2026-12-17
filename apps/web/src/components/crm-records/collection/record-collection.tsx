import { useNavigate } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { RecordEditor } from "../changes/record-editor";
import { sectionLabels, singularLabels, type CrmKind } from "../record-kinds";
import type { RecordCollectionFilters } from "./record-collection-search";
import { CrmExport } from "./record-export";
import { RecordList, type CrmListRow } from "./record-list";
import type { useRecordCollectionState } from "./use-record-collection-state";
import {
  archivedFromFilterValue,
  recordFilterValue,
  type RecordFilterFieldId,
} from "@/components/crm-records/collection/record-filters";
import { FilterBar, type FilterField } from "@/components/filters";
import { MobileSectionActions } from "@/components/layout/mobile-section-nav";
import { PageHeader } from "@/components/layout/page-header";
import {
  CollectionToolbar,
  PageSection,
  useMobileSectionActions,
} from "@/components/layout/page-layout";
import { RecordResourceBoundary } from "@/components/records/record-resource-state";
import { useCursorPages, type AppTablePagination } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useMinWidth } from "@/hooks/use-min-width";
import { directoryLink } from "@/lib/navigation/record-links";
import type { ResourceState } from "@/lib/resource-state";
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

export type CollectionFiltersProps = {
  filters: RecordCollectionFilters;
  onFiltersChange: (filters: RecordCollectionFilters) => void;
};

export function RecordCollection({
  kind,
  filters: { search = "", archived = false },
  onFiltersChange,
  collection: { organizationId, debounced, pages },
  state,
  fetching,
  placeholder,
  onRetry,
  creationBlocked = false,
  requestCreate = (create) => create(),
  defaultCurrency,
  toolbarActions,
  renderResults,
  loading,
  resultCount,
}: CollectionFiltersProps & {
  kind: CrmKind;
  collection: ReturnType<typeof useRecordCollectionState>;
  state: ResourceState<CrmListRow[]>;
  fetching: boolean;
  placeholder: boolean;
  onRetry: () => void;
  creationBlocked?: boolean;
  requestCreate?: (create: () => void) => void;
  defaultCurrency?: string | null;
  toolbarActions?: ReactNode;
  renderResults?: (onCreate?: () => void) => ReactNode;
  loading?: ReactNode;
  resultCount?: number;
}) {
  const mobile = !useMinWidth("md");
  const sectionActions = useMobileSectionActions();
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const mutation = useRecordMutation(organizationId, kind);
  const rows = state.data ?? [];
  const startCreating = () => {
    requestCreate(() => {
      mutation.reset();
      setCreating(true);
    });
  };
  const filtered = debounced.query !== "" || archived;
  const onCreate = creationBlocked ? undefined : startCreating;
  const pagination = collectionPagination(rows, pages);
  // The unfiltered empty state shows its own create action, so the header leaves its copy out.
  const loaded = state.status === "ready" && !placeholder;
  const shownCount = resultCount ?? rows.length;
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
    <>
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
          actions={toolbarActions}
        />
        <RecordResourceBoundary
          noun={kind}
          state={state}
          onRetry={onRetry}
          loading={loading ?? <RecordList kind={kind} rows={[]} pagination={pagination} loading />}
        >
          {() =>
            renderResults ? (
              renderResults(filtered ? undefined : onCreate)
            ) : (
              <RecordList
                kind={kind}
                rows={rows}
                fetching={fetching}
                pagination={pagination}
                filtered={filtered}
                onCreate={onCreate}
              />
            )
          }
        </RecordResourceBoundary>
      </PageSection>
      {creating && (
        <RecordEditor
          kind={kind}
          defaultCurrency={defaultCurrency}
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
