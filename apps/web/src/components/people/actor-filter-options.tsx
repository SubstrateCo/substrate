import type { FilterOption } from "@/components/filters";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { actorGroups } from "@/components/people/actor-groups";
import type { SelectableActor } from "@/components/people/actor-select";
import { actorIdentity } from "@/lib/actors/identity";

export function actorFilterOptions(actors: readonly SelectableActor[]): FilterOption[] {
  return actorGroups(actors).flatMap(({ label, items }) =>
    items.map((actor) => ({
      value: actor.entityId,
      label: actor.name,
      detail: actor.email,
      icon: <ActorAvatar actor={actorIdentity(actor)} size="xs" />,
      group: label,
    })),
  );
}
