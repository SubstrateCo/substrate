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
  const identity = useWorkspaceScope();
  // Access can expand without a version change. A refresh cannot review IDs for the user.
  const [reviewed, setReviewed] = useState<string[] | null>(null);
  const open = reviewed !== null && reviewed.every((id) => selected.has(id));
  if (reviewed && !open) setReviewed(null);
  const [query, setQuery] = useState("");
  const search = useSearchDebounce(
    query,
    JSON.stringify([identity.organizationId, identity.userId, target]),
  );
  const active = open && !disabled && !search.pending;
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
  const records = useQueries({ queries: recordQueries }).at(0);
  const people = useQueries({ queries: peopleQueries }).at(0);
  const result = records ?? people;
  const loading = search.pending || result?.isFetching;
  const options = new Map<string, string>();
  if (active && result?.fetchStatus === "idle" && !result.error) {
    for (const hit of records?.data ?? []) if (hit.kind === target) options.set(hit.id, hit.title);
    for (const person of people?.data ?? []) options.set(person.entityId, person.title);
    for (const id of selected.keys()) options.delete(id);
  }
  const action = selected.size && !multiple ? "Change" : "Add";
  const empty = result?.error ? "Search unavailable." : "No matches.";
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
      empty={loading ? "Searching…" : empty}
    >
      <CommandGroup>
        {[...options].map(([id, title]) => (
          <SearchableSelectItem
            key={id}
            value={id}
            selected={false}
            onSelect={() => {
              if (!active || !options.has(id)) return;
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
