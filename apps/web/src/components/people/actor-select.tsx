import { useState, type ReactElement, type ReactNode } from "react";

import {
  SearchableSelect,
  SearchableSelectItem,
  type SearchableSelectTriggerProps,
} from "@/components/forms/searchable-select";
import { ActorAvatar, ActorKindTag } from "@/components/people/actor-avatar";
import { actorGroups } from "@/components/people/actor-groups";
import { CommandGroup } from "@/components/ui/command";
import { actorIdentity, actorLabel, type TypedActor } from "@/lib/actors/identity";

export type SelectableActor = TypedActor & { entityId: string; email?: string | null };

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
  const select = (next: string | null) => {
    if (next !== value) onChange(next);
    setOpen(false);
  };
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
      {unassigned && (
        <CommandGroup>
          <ActorOption label={unassigned} selected={value === null} onSelect={() => select(null)} />
        </CommandGroup>
      )}
      {actorGroups(actors).map(({ label, items }) => (
        <CommandGroup key={label} heading={label}>
          {items.map((item) => (
            <ActorOption
              key={item.entityId}
              label={item.name}
              item={item}
              selected={item.entityId === value}
              onSelect={() => select(item.entityId)}
            />
          ))}
        </CommandGroup>
      ))}
    </SearchableSelect>
  );
}

function ActorOption({
  label,
  item,
  selected,
  onSelect,
}: {
  label: string;
  item?: SelectableActor;
  selected: boolean;
  onSelect: () => void;
}) {
  const actor = item && actorIdentity(item);
  return (
    <SearchableSelectItem
      value={label}
      keywords={item?.email ? [item.email] : undefined}
      selected={selected}
      aria-label={actorLabel(actor, label)}
      onSelect={onSelect}
    >
      <ActorAvatar actor={actor} size="xs" />
      <span className="grid min-w-0 flex-1">
        {/* The group heading says "Agents"; only an external assistant adds its provider tag. */}
        {actor?.kind === "agent" && actor.provider ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate">{label}</span>
            <ActorKindTag actor={actor} size="sm" className="shrink-0" />
          </span>
        ) : (
          <span className="truncate">{label}</span>
        )}
        {item?.email && (
          <span className="truncate text-xs text-muted-foreground">{item.email}</span>
        )}
      </span>
    </SearchableSelectItem>
  );
}
