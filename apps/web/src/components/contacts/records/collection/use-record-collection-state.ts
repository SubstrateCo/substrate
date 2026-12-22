import type { ContactKind } from "../record-kinds";
import type { RecordCollectionFilters } from "./record-collection-search";
import { useCursorPages } from "@/components/data-table";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";

export function useRecordCollectionState(kind: ContactKind, filters: RecordCollectionFilters) {
  const { organizationId } = useWorkspaceScope();
  const { search = "", archived = false } = filters;
  const debounced = useSearchDebounce(search, JSON.stringify([organizationId, kind, archived]));
  const pages = useCursorPages<string>();
  return { organizationId, debounced, pages };
}
