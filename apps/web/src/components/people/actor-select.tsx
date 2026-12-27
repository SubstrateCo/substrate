import { useState, type ReactElement, type ReactNode } from "react";

import {
  SearchableSelect,
  SearchableSelectItem,
  type SearchableSelectTriggerProps,
} from "@/components/forms/searchable-select";
import { ActorAvatar, ActorKindTag } from "@/components/people/actor-avatar";
import { CommandGroup } from "@/components/ui/command";
import { actorIdentity, actorLabel, type TypedActor } from "@/lib/actors/identity";

export type SelectableActor = TypedActor & { entityId: string; email?: string | null };
type Option = { value: string | null; label: string; actor?: SelectableActor };
type Group = { value: string; label?: string; items: Option[] };

/**
 * Chooses one person or agent, such as an assignee or a new owner. People and agents are listed in
 * their own groups. `unassigned` names the empty choice; pass `false` when a choice is required.
 */
export function ActorSelect({
  value,
  actors,
  onChange,
  trigger,
  children,
  searchLabel = "Search people and agents",
  unassigned = "Unassigned",
  disabled,
  query,
  onQueryChange,
  status,
}: {
  value: string | null;
  actors: readonly SelectableActor[];
  onChange: (value: string | null) => void;
  trigger: ReactElement<SearchableSelectTriggerProps>;
  children: ReactNode;
  searchLabel?: string;
  unassigned?: string | false;
  disabled?: boolean;
  query?: string;
  onQueryChange?: (query: string) => void;
  status?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const option = (actor: SelectableActor): Option => ({
    value: actor.entityId,
    label: actor.name,
    actor,
  });
  const empty: Option = { value: null, label: unassigned || "" };
  const sorted = actors.toSorted((a, b) => a.name.localeCompare(b.name));
  const people = sorted.filter((actor) => actor.type !== "agent").map(option);
  const agents = sorted.filter((actor) => actor.type === "agent").map(option);
  const groups: Group[] = [
    { value: "unassigned", items: unassigned ? [empty] : [] },
    { value: "people", label: "People", items: people },
    { value: "agents", label: "Agents", items: agents },
  ].filter((group) => group.items.length > 0);
  return (
    <SearchableSelect
      open={open}
      onOpenChange={setOpen}
      disabled={disabled}
      trigger={trigger}
      triggerContent={children}
      searchLabel={searchLabel}
      empty="No one matches."
      query={query}
      onQueryChange={onQueryChange}
      shouldFilter={!onQueryChange}
      status={status}
    >
      {groups.map((group) => (
        <CommandGroup key={group.value} heading={group.label}>
          {group.items.map((item) => (
            <ActorOption
              key={item.value ?? "unassigned"}
              item={item}
              selected={item.value === value}
              onSelect={() => {
                if (item.value !== value) onChange(item.value);
                setOpen(false);
              }}
            />
          ))}
        </CommandGroup>
      ))}
    </SearchableSelect>
  );
}

function ActorOption({
  item,
  selected,
  onSelect,
}: {
  item: Option;
  selected: boolean;
  onSelect: () => void;
}) {
  const actor = item.actor && actorIdentity(item.actor);
  return (
    <SearchableSelectItem
      value={item.label}
      keywords={item.actor?.email ? [item.actor.email] : undefined}
      selected={selected}
      aria-label={actorLabel(actor, item.label)}
      onSelect={onSelect}
    >
      <ActorAvatar actor={actor} size="xs" />
      <span className="grid min-w-0 flex-1">
        {/* The group heading says "Agents"; only an external assistant adds its provider tag. */}
        {actor?.kind === "agent" && actor.provider ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate">{item.label}</span>
            <ActorKindTag actor={actor} size="sm" className="shrink-0" />
          </span>
        ) : (
          <span className="truncate">{item.label}</span>
        )}
        {item.actor?.email && (
          <span className="truncate text-xs text-muted-foreground">{item.actor.email}</span>
        )}
      </span>
    </SearchableSelectItem>
  );
}
