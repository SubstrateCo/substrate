import type {
  InteractionDirectory as DirectoryInput,
  InteractionTimeline,
} from "@substrate/contracts/context/interactions";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useMemo, useState } from "react";

import {
  frequencyField,
  periodField,
  useSourceCalendarField,
} from "../filters/interaction-filter-fields";
import { useInteractionSearch } from "../filters/interaction-filters";
import { directoryFilters } from "../filters/interaction-search";
import type { getInteractionDirectory } from "@/api/context/interactions";
import {
  AppTable,
  createAppColumnHelper,
  dateTimeColumn,
  tableLink,
} from "@/components/data-table";
import { FilterBar, SortControl, type FilterField, type SortOption } from "@/components/filters";
import { PageToolbar, PageSection } from "@/components/layout/page-layout";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { interactionDirectoryOptions } from "@/queries/context/interactions";
import { Building2, Users, Hash } from "lucide-react";

type DirectoryRow = Awaited<ReturnType<typeof getInteractionDirectory>>["items"][number];
type DirectorySort = NonNullable<DirectoryInput["sort"]>;

const sortOptions: SortOption<DirectorySort>[] = [
  { value: "latest", label: "Latest activity" },
  { value: "name", label: "Name" },
  { value: "count", label: "Most interactions" },
];

/** A profile's activity has its own search, so opening one leaves the directory's filters. */
const directoryFiltersCleared = {
  search: undefined,
  repeat: undefined,
  countOperator: undefined,
  count: undefined,
  countUntil: undefined,
  directorySort: undefined,
};

const column = createAppColumnHelper<DirectoryRow>();
const maxPageSize = 100;

function directoryColumns(type: DirectoryInput["type"], when: boolean) {
  return column.columns([
    column.accessor("name", {
      header: "Name",
      cell: ({ row }) => (
        <Link
          to="/interactions"
          search={(previous) => ({
            ...previous,
            section: type === "people" ? "person" : "company",
            profileId: row.original.entityId,
            tab: undefined,
            ...directoryFiltersCleared,
          })}
          className={tableLink}
          title={row.original.name}
        >
          {row.original.name}
        </Link>
      ),
    }),
    column.accessor("count", {
      header: "Interactions",
      meta: { align: "end", width: "w-36" },
      cell: ({ cell }) => <cell.NumberCell />,
    }),
    ...(type === "companies"
      ? [
          column.accessor("contacts", {
            header: "Active contacts",
            meta: { align: "end", width: "w-36" },
            cell: ({ cell }) => <cell.NumberCell />,
          }),
        ]
      : []),
    ...(when
      ? [
          dateTimeColumn<DirectoryRow>((row) => row.last, {
            id: "last",
            header: "Last interaction",
          }),
        ]
      : []),
  ]);
}

export function InteractionDirectory({
  period,
  type,
}: {
  period: InteractionTimeline;
  type: DirectoryInput["type"];
}) {
  const { params, setParams, listFilters, fields } = useInteractionSearch();
  const search = params.search ?? "";
  const { repeat = false, ...countFilter } = directoryFilters(type, params);
  const sort: DirectorySort = params.directorySort ?? "latest";
  const mobile = !useMinWidth("md");
  const calendarFields = useSourceCalendarField();
  const [pageSize, setPageSize] = useState<number>();
  const debounced = useSearchDebounce(search, `${repeat}:${sort}`);
  const countField: FilterField<"count"> = {
    id: "count",
    label: "Interaction count",
    icon: Hash,
    kind: "number",
  };
  return (
    <PageSection>
      <PageToolbar
        search={{
          label: type === "people" ? "Search people" : "Search organizations",
          value: search,
          onChange: (value) => setParams({ search: value || undefined }),
        }}
        actions={
          <SortControl
            options={sortOptions.filter(({ value }) => fields.when || value !== "latest")}
            value={sort}
            onValueChange={(value) => setParams({ directorySort: value })}
            iconOnly={mobile}
          />
        }
        filters={
          <FilterBar
            aria-label="Directory filters"
            fields={[
              ...(fields.when ? [periodField({ allTime: true })] : []),
              type === "people" ? countField : frequencyField,
              ...calendarFields,
            ]}
            {...listFilters(
              { repeat, ...countFilter },
              ({ repeat, countOperator, count, countUntil }) =>
                setParams({ repeat: repeat || undefined, countOperator, count, countUntil }),
            )}
          />
        }
      />
      <DirectoryPage
        when={fields.when}
        filterKey={JSON.stringify([period, debounced.query, repeat, sort, countFilter])}
        input={{
          ...period,
          type,
          pageSize,
          search: debounced.query,
          repeat: repeat ? "true" : undefined,
          sort,
          ...countFilter,
        }}
        pending={debounced.pending || pageSize === undefined}
        onFitPageSize={(rows) => setPageSize(Math.min(rows, maxPageSize))}
      />
    </PageSection>
  );
}

function DirectoryPage({
  when,
  filterKey,
  input,
  pending,
  onFitPageSize,
}: {
  when: boolean;
  filterKey: string;
  input: DirectoryInput;
  pending: boolean;
  onFitPageSize: (rows: number) => void;
}) {
  const [pagination, setPagination] = useState({ key: filterKey, offset: 0 });
  const offset = pagination.key === filterKey ? pagination.offset : 0;
  const setOffset = (next: number) => setPagination({ key: filterKey, offset: next });
  const query = useQuery({
    ...interactionDirectoryOptions({ ...input, offset }),
    enabled: !pending,
    placeholderData: keepPreviousData,
  });
  const pageSize = input.pageSize ?? 1;
  const columns = useMemo(() => directoryColumns(input.type, when), [input.type, when]);
  return (
    <AppTable
      name={input.type === "people" ? "People directory" : "Organization directory"}
      columns={columns}
      data={query.data?.items ?? []}
      getRowId={(row) => row.entityId}
      loading={!query.data && !query.error}
      loadingMessage="Loading interaction directory"
      fetching={query.isPlaceholderData}
      error={query.error}
      errorTitle="Couldn’t load the directory"
      onRetry={() => void query.refetch()}
      empty={{
        title: input.type === "people" ? "No matching people" : "No matching organizations",
        description: "Only records with readable logged interactions appear here.",
        icon: input.type === "people" ? Users : Building2,
      }}
      pagination={{
        mode: "server",
        pageIndex: Math.floor(offset / pageSize),
        pageSize,
        hasNextPage: Boolean(query.data?.more),
        onPageChange: (pageIndex) => setOffset(pageIndex * pageSize),
        onFitPageSize,
      }}
    />
  );
}
