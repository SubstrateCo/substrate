import type { RelationItem } from "@substrate/contracts/objects/relations";

import { useQueries } from "@tanstack/react-query";

import { useState } from "react";

import { SearchableSelect, SearchableSelectItem } from "@/components/forms/searchable-select";
import { Button } from "@/components/ui/button";
import { CommandGroup } from "@/components/ui/command";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { searchOptions } from "@/queries/context/search";
import { relationPeopleOptions } from "@/queries/objects/relation-values";

function useRelationOptions(
  target: RelationItem["entityType"],
  query: string,
  enabled: boolean,
  selected: ReadonlyMap<string, string>,
) {
  const identity = useWorkspaceScope();
  const search = useSearchDebounce(query, [identity.organizationId, identity.userId, target]);
  const active = enabled && !search.pending;
  const recordQueries =
    active && target !== "actor"
      ? [
          {
            ...searchOptions({
              organizationId: identity.organizationId,
              kind: target,
              query: search.query,
              limit: 30,
            }),
            refetchOnMount: "always" as const,
          },
        ]
      : [];
  const peopleQueries =
    active && target === "actor" ? [relationPeopleOptions(identity, search.query)] : [];
  const [records] = useQueries({ queries: recordQueries });
  const [people] = useQueries({ queries: peopleQueries });
  const result = records ?? people;
  const options = new Map<string, string>();
  if (search.pending || result?.isFetching) return { options, empty: "Searching…" };
  if (result?.error) return { options, empty: "Search unavailable." };
  if (active && result?.fetchStatus === "idle") {
    for (const hit of records?.data ?? []) if (hit.kind === target) options.set(hit.id, hit.title);
    for (const person of people?.data ?? []) options.set(person.entityId, person.title);
    for (const id of selected.keys()) options.delete(id);
  }
  return { options, empty: "No matches." };
}

export function RelationPicker({
  target,
  name,
  selected,
  multiple,
  disabled,
  onSelect,
}: {
  target: RelationItem["entityType"];
  name: string;
  selected: ReadonlyMap<string, string>;
  multiple: boolean;
  disabled: boolean;
  onSelect: (id: string, reviewed: string[]) => void;
}) {
  // Access can expand without a version change. A refresh cannot review IDs for the user.
  const [reviewed, setReviewed] = useState<string[] | null>(null);
  const open = reviewed !== null && reviewed.every((id) => selected.has(id));
  if (reviewed && !open) setReviewed(null);
  const [query, setQuery] = useState("");
  const { options, empty } = useRelationOptions(target, query, open && !disabled, selected);
  const action = selected.size && !multiple ? "Change" : "Add";
  return (
    <SearchableSelect
      open={open}
      onOpenChange={(next) => {
        setReviewed(next ? [...selected.keys()] : null);
        setQuery("");
      }}
      disabled={disabled || selected.size >= 100}
      trigger={
        <Button type="button" variant="property" size="sm" aria-label={`${action} ${name}`} />
      }
      triggerContent={action}
      searchLabel={target === "actor" ? "Search workspace members" : `Search ${name}`}
      query={query}
      onQueryChange={(text) => setQuery(text.slice(0, 200))}
      shouldFilter={false}
      empty={empty}
    >
      <CommandGroup>
        {[...options].map(([id, title]) => (
          <SearchableSelectItem
            key={id}
            value={id}
            selected={false}
            onSelect={() => {
              if (!open || !options.has(id)) return;
              setReviewed(null);
              onSelect(id, reviewed);
            }}
          >
            {title || "Untitled"}
          </SearchableSelectItem>
        ))}
      </CommandGroup>
    </SearchableSelect>
  );
}
