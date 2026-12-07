import type { InteractionFilters } from "@substrate/contracts/context/interaction-filters";
import type { InteractionDirectory as DirectoryInput } from "@substrate/contracts/context/interactions";
import { formatRelativeTime } from "@substrate/contracts/format/date";

import { useInfiniteQuery } from "@tanstack/react-query";

import { useState } from "react";
import { View } from "react-native";

import {
  CountFilterButton,
  frequencyField,
  periodField,
  useSourceCalendarField,
} from "./filters/interaction-fields";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import {
  interactionFieldValue,
  interactionFiltersFrom,
  interactionInput,
} from "@/features/records/interactions/interaction-filters";
import { recordRequests } from "@/features/records/requests";
import { FilterBar } from "@/features/records/ui/filter-bar";
import { useDebounced } from "@/features/records/ui/layout";
import { PagedList } from "@/features/records/ui/record-list";
import { Row } from "@/features/records/ui/rows";
import { PickerSheet } from "@/features/records/ui/sheet";
import { asHref, interactionProfileHref } from "@/features/workspace/routes";
import { queryKeys, type QueryScope } from "@/queries/keys";
import { router } from "expo-router";
import { ArrowUpDown, Building2, Users } from "lucide-react-native";

type DirectorySort = NonNullable<DirectoryInput["sort"]>;
const sortOptions: { value: DirectorySort; label: string }[] = [
  { value: "latest", label: "Latest activity" },
  { value: "name", label: "Name" },
  { value: "count", label: "Most interactions" },
];
const pageSize = 50;

/**
 * The People or Companies directory, as the web: search, sort, Period, Interaction count (people)
 * or Frequency (companies), and Source calendar. A row opens the interaction profile.
 */
export function InteractionDirectory({
  scope,
  type,
}: {
  scope: QueryScope;
  type: "people" | "companies";
}) {
  const calendarFields = useSourceCalendarField(scope);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<DirectorySort>("latest");
  const [sorting, setSorting] = useState(false);
  const [filters, setFilters] = useState<InteractionFilters>({ days: "30" });
  const term = useDebounced(search.trim());
  const people = type === "people";
  const input = {
    ...interactionInput(scope.organizationId, filters),
    type,
    search: term || undefined,
    repeat: filters.repeat ? ("true" as const) : undefined,
    countOperator: filters.countOperator,
    count: filters.count,
    countUntil: filters.countUntil,
    sort,
    pageSize,
  };
  const query = useInfiniteQuery({
    queryKey: queryKeys.list(scope, "interactions", { view: "directory", ...input }),
    initialPageParam: 0,
    queryFn: ({ signal, pageParam }) =>
      recordRequests.interactionDirectory({ ...input, offset: pageParam }, { signal }),
    getNextPageParam: (page, pages) => (page.more ? pages.length * pageSize : undefined),
    retry: false,
  });
  const placeholder = people ? "Search people" : "Search organizations";
  return (
    <View className="flex-1">
      <View className="flex-row items-center gap-2 px-3 pt-3">
        <Input
          value={search}
          onChangeText={setSearch}
          placeholder={placeholder}
          accessibilityLabel={placeholder}
          autoCorrect={false}
          returnKeyType="search"
          maxLength={200}
          className="h-9 flex-1"
        />
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel={`Sort by ${sortOptions.find((option) => option.value === sort)?.label}`}
          onPress={() => setSorting(true)}
        >
          <Icon as={ArrowUpDown} className="size-4 text-foreground" />
        </Button>
      </View>
      <FilterBar
        label="Directory filters"
        fields={[
          periodField({ allTime: true }),
          ...(people ? [] : [frequencyField]),
          ...calendarFields,
        ]}
        value={interactionFieldValue(filters)}
        onChange={(value) => setFilters(interactionFiltersFrom(value, filters))}
        trailing={
          people ? (
            <CountFilterButton
              value={filters}
              onChange={(count) => setFilters({ ...filters, ...count })}
            />
          ) : undefined
        }
      />
      <PagedList
        query={query}
        noun="interaction directory"
        items={(pages) => pages.flatMap((page) => page.items)}
        keyOf={(row) => row.entityId}
        empty={{
          icon: people ? Users : Building2,
          title: people ? "No matching people" : "No matching organizations",
          description: "Only records with readable logged interactions appear here.",
        }}
        renderItem={(row) => (
          <Row
            title={row.name}
            subtitle={[
              `${row.count} ${row.count === 1 ? "interaction" : "interactions"}`,
              people ? null : `${row.contacts} active contacts`,
              formatRelativeTime(row.last),
            ]
              .filter(Boolean)
              .join(" · ")}
            chevron
            onPress={() =>
              router.push(
                asHref(interactionProfileHref(people ? "person" : "company", row.entityId)),
              )
            }
          />
        )}
      />
      {sorting ? (
        <PickerSheet
          title="Sort by"
          value={sort}
          choices={sortOptions}
          onSelect={setSort}
          onClose={() => setSorting(false)}
        />
      ) : null}
    </View>
  );
}
