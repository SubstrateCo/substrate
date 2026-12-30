import {
  atLeast,
  permissionLabels,
  type PermissionLevel,
  type ReadWriteLevel,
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
  workspaceLevel,
  levels,
  onChange,
  onRemove,
}: {
  people: readonly AccessPerson[];
  members: readonly { actorEntityId: string; level: PermissionLevel; isLastActiveOwner: boolean }[];
  pending: boolean;
  workspaceLevel?: ReadWriteLevel | null;
  levels: readonly PermissionLevel[];
  onChange?: (person: AccessPerson, level: PermissionLevel) => void;
  onRemove?: (person: AccessPerson) => void;
}) {
  if (!members.length)
    return <FieldDescription>No one has a direct access grant.</FieldDescription>;
  const rows = members.map((member) => ({
    member,
    person: people.find((person) => person.entityId === member.actorEntityId),
  }));
  return (
    <PeopleList
      fill
      label="People with access"
      items={ownersFirst(
        rows,
        (row) => row.member.level === "owner",
        (row) => row.person?.name ?? "",
      )}
      itemKey={(row) => row.member.actorEntityId}
      searchable={(row) => row.person ?? { name: "" }}
      renderItem={({ member, person }) => {
        const onlyOwner = member.isLastActiveOwner;
        const editable = !!person && !onlyOwner;
        return (
          <PersonRow
            actor={actorIdentity(person ?? { name: "Unavailable member" })}
            meta={onlyOwner ? "Only owner" : person?.email}
            status={
              workspaceLevel &&
              !atLeast(member.level, workspaceLevel) && (
                <FieldDescription>
                  Effective: {permissionLabels[workspaceLevel]} via workspace
                </FieldDescription>
              )
            }
            disabled={pending}
            level={
              editable && onChange ? (
                <OptionSelect
                  value={member.level}
                  disabled={pending}
                  options={levels.map((value) => ({ value, label: permissionLabels[value] }))}
                  onChange={(level) => {
                    if (level !== member.level) onChange(person, level);
                  }}
                  trigger={{
                    size: "sm",
                    variant: "ghost",
                    "aria-label": `${person.name} permission`,
                    width: "fill",
                    children: permissionLabels[member.level],
                  }}
                  content={{ position: "popper", align: "end" }}
                />
              ) : (
                <PersonLevel>{permissionLabels[member.level]}</PersonLevel>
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
