import { organizationSettingsAccess } from "@substrate/contracts/auth/roles";

import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { RecordEditor } from "../changes/record-editor";
import { sectionLabels, singularLabels, type CrmKind } from "../record-kinds";
import type { RecordCollectionFilters } from "./record-collection-search";
import {
  archivedFromFilterValue,
  recordFilterValue,
  type RecordFilterFieldId,
} from "./record-filters";
import { RecordList, type CrmListRow } from "./record-list";
import type { useRecordCollectionState } from "./use-record-collection-state";
import { contactsExportUrl, crmExportUrl } from "@/api/exports";
import { DownloadMenu } from "@/components/exports/download-menu";
import { FilterBar, type FilterField } from "@/components/filters";
import { PageSection, PageToolbar, PageView } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { RecordResourceBoundary } from "@/components/records/record-resource-state";
import { Button } from "@/components/ui/button";
import { directoryLink } from "@/lib/navigation/record-links";
import type { ResourceState } from "@/lib/resource-state";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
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
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const organization = useQuery(currentOrganizationQueryOptions(organizationId));
  const rows = state.data ?? [];
  const filtered = debounced.query !== "" || archived;
  const onCreate = creationBlocked ? undefined : () => requestCreate(() => setCreating(true));
  const pagination = pages.tablePagination(
    rows.length === pageSize ? rows.at(-1)?.entityId : undefined,
    { pageSize },
  );
  const loaded = state.status === "ready" && !placeholder;
  const emptyStateCreates =
    loaded &&
    (resultCount ?? rows.length) === 0 &&
    !filtered &&
    search === "" &&
    pages.pageIndex === 0;
  const canExport =
    !organization.error && organizationSettingsAccess(organization.data?.role).allowed;
  const exportUrl = (format: "csv" | "json") => {
    const base = {
      organizationId,
      archived: archived ? ("archived" as const) : ("active" as const),
      search: debounced.query,
      format,
    };
    return kind === "deals"
      ? crmExportUrl({ ...base, kind })
      : contactsExportUrl({ ...base, kind });
  };
  return (
    <>
      <PageView
        header={
          <PageHeader
            title={sectionLabels[kind]}
            collapseToMobileNav
            actions={
              <>
                {canExport && (
                  <DownloadMenu
                    label={`Download ${kind}`}
                    scope={`All matching ${kind}`}
                    urls={{ csv: exportUrl("csv"), json: exportUrl("json") }}
                  />
                )}
                {!emptyStateCreates && (
                  <Button size="sm" disabled={!onCreate} onClick={onCreate}>
                    <Plus aria-hidden />
                    New {singularLabels[kind]}
                  </Button>
                )}
              </>
            }
          />
        }
      >
        <PageSection>
          <PageToolbar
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
            loading={
              loading ?? <RecordList kind={kind} rows={[]} pagination={pagination} loading />
            }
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
      </PageView>
      {creating && (
        <RecordEditor
          {...(kind === "deals" ? { kind, defaultCurrency } : { kind })}
          onClose={() => setCreating(false)}
          onSaved={(entityId) => void navigate(directoryLink(organizationId, kind, entityId))}
        />
      )}
    </>
  );
}
