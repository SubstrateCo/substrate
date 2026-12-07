import type { InteractionFilters } from "@substrate/contracts/context/interaction-filters";

import { useInfiniteQuery } from "@tanstack/react-query";

import { useState } from "react";
import { View } from "react-native";

import {
  loggedByField,
  originField,
  periodField,
  scopeField,
  typeField,
  useSourceCalendarField,
} from "./filters/interaction-fields";
import { InteractionRow } from "./interaction-row";
import {
  interactionFieldValue,
  interactionFiltersFrom,
  interactionInput,
} from "@/features/records/interactions/interaction-filters";
import { recordQueries } from "@/features/records/queries";
import type { OnOpenRecord } from "@/features/records/types";
import { FilterBar } from "@/features/records/ui/filter-bar";
import { SearchBar, useDebounced } from "@/features/records/ui/layout";
import { PagedList } from "@/features/records/ui/record-list";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import type { QueryScope } from "@/queries/keys";
import { MessagesSquare } from "lucide-react-native";

/**
 * The interactions timeline, as the web: search, Period, Logged by, Type, Origin and Source
 * calendar. A profile's activity passes its subject, and a company's adds Scope.
 */
export function InteractionFeed({
  scope,
  onOpenRecord,
  subject,
}: {
  scope: QueryScope;
  onOpenRecord: OnOpenRecord;
  subject?: { contactEntityId?: string; companyEntityId?: string };
}) {
  const apps = useWorkspaceApps(scope);
  const calendarFields = useSourceCalendarField(scope);
  const [search, setSearch] = useState("");
  const company = !!subject?.companyEntityId;
  const [filters, setFilters] = useState<InteractionFilters>(() => ({
    days: subject ? "all" : "30",
    loggedBy: subject ? undefined : "anyone",
    scope: company ? "related" : undefined,
  }));
  const term = useDebounced(search.trim());
  const query = useInfiniteQuery(
    recordQueries.interactionList(scope, {
      ...interactionInput(scope.organizationId, filters),
      ...subject,
      search: term || undefined,
    }),
  );
  const filtered = !!term || !!filters.kind || !!filters.origin;
  return (
    <View className="flex-1">
      <SearchBar value={search} onChange={setSearch} placeholder="Search interactions and people" />
      <FilterBar
        label="Interaction filters"
        fields={[
          periodField({ allTime: true }),
          ...(subject ? [] : [loggedByField]),
          typeField,
          originField({ calendar: apps.enabled("calendar") }),
          ...(company ? [scopeField] : []),
          ...calendarFields,
        ]}
        value={interactionFieldValue(filters)}
        onChange={(value) => setFilters(interactionFiltersFrom(value, filters))}
      />
      <PagedList
        query={query}
        noun="interactions"
        items={(pages) => pages.flatMap((page) => page.items)}
        keyOf={(item) => item.entityId}
        empty={{
          icon: MessagesSquare,
          title: filtered ? "No interactions match" : "No interactions in this period",
          description: filtered
            ? "Try a different filter."
            : "Log calls, meetings and notes from a contact, or publish them from a message.",
        }}
        renderItem={(item) => (
          <InteractionRow
            interaction={item}
            showContact
            onPress={() => onOpenRecord({ kind: "interaction", id: item.entityId })}
          />
        )}
      />
    </View>
  );
}
