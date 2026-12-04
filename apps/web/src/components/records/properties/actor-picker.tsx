import type { ReactElement, ReactNode } from "react";

import { ActorAvatar } from "@/components/people/actor-avatar";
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
import { actorIdentity, type TypedActor } from "@/lib/actors/identity";

export type PickerActor = TypedActor & { entityId: string };
type Option = { value: string | null; label: string; actor?: PickerActor };
type Group = { value: string; label?: string; items: Option[] };

const unassigned: Option = { value: null, label: "Unassigned" };

export function ActorPicker({
  value,
  actors,
  onChange,
  trigger,
  children,
  searchLabel = "Search assignees",
  placeholder = "Assign to",
  disabled,
}: {
  value: string | null;
  actors: readonly PickerActor[];
  onChange: (value: string | null) => void;
  trigger: ReactElement;
  children: ReactNode;
  searchLabel?: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  const option = (actor: PickerActor): Option => ({
    value: actor.entityId,
    label: actor.name,
    actor,
  });
  const people = actors.filter((actor) => actor.type !== "agent").map(option);
  const agents = actors.filter((actor) => actor.type === "agent").map(option);
  const groups: Group[] = [
    { value: "unassigned", items: [unassigned] },
    { value: "people", label: "People", items: people },
    { value: "agents", label: "Agents", items: agents },
  ].filter((group) => group.items.length > 0);
  const current = [...people, ...agents].find((candidate) => candidate.value === value);
  return (
    <Combobox
      disabled={disabled}
      items={groups}
      value={value ? (current ?? { value, label: "" }) : unassigned}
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
                {(item: Option) => (
                  <ComboboxItem key={item.value ?? "unassigned"} value={item}>
                    <ActorAvatar actor={item.actor && actorIdentity(item.actor)} size="xs" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  </ComboboxItem>
                )}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
