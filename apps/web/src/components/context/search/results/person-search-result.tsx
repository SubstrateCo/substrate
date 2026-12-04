import { searchRowClass, SearchRowFrame } from "./search-row";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { CommandGroup, CommandItem } from "@/components/ui/command";
import type { ActorIdentity } from "@/lib/actors/identity";

export type PersonSearchItem = {
  id: string;
  name: string;
  actor: ActorIdentity;
  /** The second line, such as the person's email or "Agent". */
  detail?: string;
};

/** People and agents that match the search. Choosing one opens your direct message with them. */
export function PersonSearchResults({
  people,
  pendingId,
  onSelect,
}: {
  people: readonly PersonSearchItem[];
  pendingId?: string;
  onSelect: (person: PersonSearchItem) => void;
}) {
  if (!people.length) return null;
  return (
    <CommandGroup heading="People">
      {people.map((person) => (
        <SearchRowFrame key={person.id}>
          <CommandItem
            value={`person-${person.id}`}
            aria-label={`Message ${person.name}`}
            aria-busy={pendingId === person.id || undefined}
            disabled={!!pendingId}
            onSelect={() => onSelect(person)}
            // oxlint-disable-next-line shadcn/require-static-classes -- The shared classes match the other search rows.
            className={searchRowClass}
          >
            <ActorAvatar actor={person.actor} />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{person.name}</span>
              {person.detail && (
                <span className="block truncate text-xs text-muted-foreground">
                  {person.detail}
                </span>
              )}
            </span>
          </CommandItem>
        </SearchRowFrame>
      ))}
    </CommandGroup>
  );
}
