import { useQuery } from "@tanstack/react-query";

import {
  RecordCollection,
  type CollectionFiltersProps,
} from "@/components/contacts/records/collection/record-collection";
import type { ContactListRow } from "@/components/contacts/records/collection/record-list";
import { useRecordCollectionState } from "@/components/contacts/records/collection/use-record-collection-state";
import { resourceState } from "@/lib/resource-state";
import { collectionOptions } from "@/queries/records/collection";

export function ContactCollection({
  kind,
  filters,
  onFiltersChange,
}: CollectionFiltersProps & { kind: "contacts" | "companies" }) {
  const collection = useRecordCollectionState(kind, filters);
  const { organizationId, debounced, pages } = collection;
  const query = useQuery({
    ...collectionOptions(
      organizationId,
      kind,
      debounced.query,
      filters.archived ?? false,
      pages.cursor,
    ),
    enabled: !debounced.pending,
  });
  const rows: ContactListRow[] | undefined = Array.isArray(query.data)
    ? query.data.flatMap((row) => {
        if ("contact" in row) {
          const { entityId, displayName, notes } = row.contact;
          return [{ entityId, name: displayName, description: notes }];
        }
        if ("domain" in row)
          return [{ entityId: row.entityId, name: row.name, description: row.domain }];
        return [];
      })
    : undefined;
  return (
    <RecordCollection
      kind={kind}
      filters={filters}
      onFiltersChange={onFiltersChange}
      collection={collection}
      state={resourceState({ data: rows, error: query.error })}
      fetching={query.isFetching}
      placeholder={query.isPlaceholderData}
      onRetry={() => void query.refetch()}
    />
  );
}
