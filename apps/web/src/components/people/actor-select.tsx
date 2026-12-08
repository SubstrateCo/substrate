import type { ReactElement, ReactNode } from "react";

import { ActorAvatar, ActorKindTag } from "@/components/people/actor-avatar";
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  ComboboxSearch,
  ComboboxTrigger,
} from "@/components/ui/combobox";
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
  placeholder = searchLabel,
  unassigned = "Unassigned",
  disabled,
}: {
  value: string | null;
  actors: readonly SelectableActor[];
  onChange: (value: string | null) => void;
  trigger: ReactElement;
  children: ReactNode;
  searchLabel?: string;
  placeholder?: string;
  unassigned?: string | false;
  disabled?: boolean;
}) {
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
  let selected: Option | null = unassigned ? empty : null;
  if (value)
    selected = [...people, ...agents].find((candidate) => candidate.value === value) ?? {
      value,
      label: "",
    };
  return (
    <Combobox
      disabled={disabled}
      items={groups}
      value={selected}
      onValueChange={(next) => {
        const chosen = next?.value ?? null;
        if (chosen !== value) onChange(chosen);
      }}
      isItemEqualToValue={(item, chosen) => item.value === chosen.value}
    >
      <ComboboxTrigger render={trigger}>{children}</ComboboxTrigger>
      <ComboboxContent>
        <ComboboxSearch aria-label={searchLabel} placeholder={placeholder} />
        <ComboboxEmpty>No one matches.</ComboboxEmpty>
        <ComboboxList>
          {(group: Group) => (
            <ComboboxGroup key={group.value} items={group.items}>
              {group.label && <ComboboxLabel>{group.label}</ComboboxLabel>}
              <ComboboxCollection>
                {(item: Option) => <ActorOption key={item.value ?? "unassigned"} item={item} />}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

function ActorOption({ item }: { item: Option }) {
  const actor = item.actor && actorIdentity(item.actor);
  return (
    <ComboboxItem value={item} aria-label={actorLabel(actor, item.label)}>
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
    </ComboboxItem>
  );
}
