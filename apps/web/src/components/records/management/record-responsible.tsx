import { recordTypes } from "@substrate/contracts/records";

import { useRecordPeople } from "./record-people-directory";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { Property } from "@/components/layout/record-section";
import { ActorProperty } from "@/components/records/properties/actor-property";

export function RecordResponsible({ actorEntityId }: { actorEntityId: string }) {
  const directory = useRecordPeople();
  const label = recordTypes.deal.responsible.label;
  if (directory.error) return <Property label={label}>Unavailable</Property>;
  if (directory.pending)
    return (
      <Property label={label}>
        <span role="status" aria-label="Loading">
          <SkeletonText width="6rem" />
        </span>
      </Property>
    );
  return (
    <ActorProperty
      kind="deal"
      value={actorEntityId}
      actors={directory.people.map((person) => ({ ...person, entityId: person.id }))}
    />
  );
}
