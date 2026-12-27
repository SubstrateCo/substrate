import { organizationSettingsAccess } from "@substrate/contracts/auth/roles";

import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useState } from "react";

import { RecordEditor } from "../changes/record-editor";
import { singularLabels, type ContactKind } from "../record-kinds";
import type { RecordCollectionFilters } from "./record-collection-search";
import {
  archivedFromFilterValue,
  recordFilterValue,
  type RecordFilterFieldId,
} from "./record-filters";
import { RecordList, type ContactListRow } from "./record-list";
import type { useRecordCollectionState } from "./use-record-collection-state";
import { contactsExportUrl } from "@/api/exports";
import { DownloadMenu } from "@/components/exports/download-menu";
import { FilterBar, type FilterField } from "@/components/filters";
import { PageBody, PageSection, PageTabBar, PageToolbar } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { RecordResourceBoundary } from "@/components/records/record-resource-state";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  selectedId,
}: CollectionFiltersProps & {
  kind: ContactKind;
  collection: ReturnType<typeof useRecordCollectionState>;
  state: ResourceState<ContactListRow[]>;
  fetching: boolean;
  placeholder: boolean;
  onRetry: () => void;
  selectedId?: string;
}) {
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const organization = useQuery(currentOrganizationQueryOptions(organizationId));
  const rows = state.data ?? [];
  const filtered = debounced.query !== "" || archived;
  const onCreate = () => setCreating(true);
  const pagination = pages.pager(
    kind,
    rows.length === pageSize ? rows.at(-1)?.entityId : undefined,
    fetching || debounced.pending,
  );
  const loaded = state.status === "ready" && !placeholder;
  const emptyStateCreates =
    loaded && rows.length === 0 && !filtered && search === "" && pages.pageIndex === 0;
  const canExport =
    !organization.error && organizationSettingsAccess(organization.data?.role).allowed;
  const exportUrl = (format: "csv" | "json") =>
    contactsExportUrl({
      organizationId,
      kind,
      archived: archived ? "archived" : "active",
      search: debounced.query,
      format,
    });
  return (
    <>
      <PageBody
        variant="pane"
        scroll="content"
        header={
          <PageHeader
            title="Contacts"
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
                  <Button size="sm" onClick={onCreate}>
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
          <div className="hidden md:block">
            <Tabs value={kind === "companies" ? "companies" : "people"} variant="line">
              <PageTabBar>
                <TabsList aria-label="Contacts sections">
                  {(["people", "companies"] as const).map((section) => (
                    <TabsTrigger key={section} value={section} asChild>
                      <Link
                        to="/contacts"
                        search={{ workspaceId: organizationId, section }}
                        aria-current={
                          (kind === "companies") === (section === "companies") ? "page" : undefined
                        }
                      >
                        {section === "people" ? "People" : "Companies"}
                      </Link>
                    </TabsTrigger>
                  ))}
                </TabsList>
              </PageTabBar>
            </Tabs>
          </div>
          <PageToolbar
            variant="pane"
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
          />
          <RecordResourceBoundary
            noun={kind}
            state={state}
            onRetry={onRetry}
            loading={<RecordList kind={kind} rows={[]} pagination={pagination} loading />}
          >
            {() => (
              <RecordList
                kind={kind}
                rows={rows}
                fetching={fetching}
                pagination={pagination}
                filtered={filtered}
                archived={archived}
                selectedId={selectedId}
                onCreate={onCreate}
              />
            )}
          </RecordResourceBoundary>
        </PageSection>
      </PageBody>
      {creating && (
        <RecordEditor
          kind={kind}
          onClose={() => setCreating(false)}
          onSaved={(entityId) => void navigate(directoryLink(organizationId, kind, entityId))}
        />
      )}
    </>
  );
}
