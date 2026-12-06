import type { FilterOption } from "@/components/filters";
import { ActorAvatar } from "@/components/people/actor-avatar";
import type { SelectableActor } from "@/components/people/actor-select";
import { actorIdentity } from "@/lib/actors/identity";

/** Filter options for people and agents, laid out like `ActorSelect`: People, then Agents, by name. */
export function actorFilterOptions(actors: readonly SelectableActor[]): FilterOption[] {
  const option = (actor: SelectableActor): FilterOption => ({
    value: actor.entityId,
    label: actor.name,
    detail: actor.email,
    icon: <ActorAvatar actor={actorIdentity(actor)} size="xs" />,
    group: actor.type === "agent" ? "Agents" : "People",
  });
  return actors
    .toSorted(
      (a, b) =>
        Number(a.type === "agent") - Number(b.type === "agent") || a.name.localeCompare(b.name),
    )
    .map(option);
}
