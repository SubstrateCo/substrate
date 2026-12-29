import type { SelectableActor } from "./actor-select";
import { byName } from "@/lib/people/people-list";

export function actorGroups(actors: readonly SelectableActor[]) {
  const people: SelectableActor[] = [];
  const agents: SelectableActor[] = [];
  for (const actor of actors) {
    (actor.type === "agent" ? agents : people).push(actor);
  }
  return [
    { label: "People", items: people.sort(byName) },
    { label: "Agents", items: agents.sort(byName) },
  ].filter(({ items }) => items.length > 0);
}
