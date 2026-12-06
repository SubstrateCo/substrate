import {
  permissionLabels,
  permissionLevels,
  type PermissionLevel,
} from "@substrate/contracts/access/levels";

import { OptionSelect } from "@/components/forms/option-select";
import { PeopleList } from "@/components/people/people-list";
import { PersonLevel, PersonRow } from "@/components/people/person-row";
import { FieldDescription } from "@/components/ui/field";
import { actorIdentity } from "@/lib/actors/identity";
import { ownersFirst } from "@/lib/people/people-list";

export type AccessPerson = {
  entityId: string;
  name: string;
  email: string;
  image?: string | null;
};

export function AccessList({
  people,
  members,
  pending,
  labels = permissionLabels,
  ownerNoun = "owner",
  onChange,
  onRemove,
  fill,
}: {
  people: readonly AccessPerson[];
  members: readonly { actorEntityId: string; level: PermissionLevel }[];
  pending: boolean;
  labels?: Record<PermissionLevel, string>;
  ownerNoun?: string;
  onChange?: (person: AccessPerson, level: PermissionLevel) => void;
  onRemove?: (person: AccessPerson) => void;
  fill?: boolean;
}) {
  const owners = members.filter((member) => member.level === "owner").length;
  if (!members.length)
    return <FieldDescription>No one has a direct access grant.</FieldDescription>;
  const rows = members.map((member) => ({
    member,
    person: people.find((person) => person.entityId === member.actorEntityId),
  }));
  return (
    <PeopleList
      fill={fill}
      label="People with access"
      items={ownersFirst(
        rows,
        (row) => row.member.level === "owner",
        (row) => row.person?.name ?? "",
      )}
      itemKey={(row) => row.member.actorEntityId}
      searchable={(row) => row.person ?? { name: "" }}
      renderItem={({ member, person }) => {
        const onlyOwner = member.level === "owner" && owners === 1;
        const editable = !!person && !onlyOwner;
        return (
          <PersonRow
            actor={actorIdentity(person ?? { name: "Unavailable member" })}
            meta={onlyOwner ? `Only ${ownerNoun}` : person?.email}
            disabled={pending}
            level={
              editable && onChange ? (
                <OptionSelect
                  value={member.level}
                  disabled={pending}
                  options={permissionLevels.map((value) => ({ value, label: labels[value] }))}
                  onChange={(level) => {
                    if (level !== member.level) onChange(person, level);
                  }}
                  trigger={{
                    size: "sm",
                    variant: "ghost",
                    "aria-label": `${person.name} permission`,
                    className: "w-30",
                  }}
                  content={{ position: "popper", align: "end" }}
                />
              ) : (
                <PersonLevel>{labels[member.level]}</PersonLevel>
              )
            }
            remove={
              editable && onRemove
                ? { label: `Remove ${person.name}’s access`, onRemove: () => onRemove(person) }
                : undefined
            }
          />
        );
      }}
    />
  );
}
