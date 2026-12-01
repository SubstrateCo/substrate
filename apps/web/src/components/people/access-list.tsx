import {
  permissionLabels,
  permissionLevels,
  type PermissionLevel,
} from "@substrate/contracts/access/levels";

import { OptionSelect } from "@/components/forms/option-select";
import { AccessRow } from "@/components/people/access-row";
import { FieldDescription } from "@/components/ui/field";
import { actorIdentity } from "@/lib/actors/identity";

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
}: {
  people: readonly AccessPerson[];
  members: readonly { actorEntityId: string; level: PermissionLevel }[];
  pending: boolean;
  labels?: Record<PermissionLevel, string>;
  ownerNoun?: string;
  onChange?: (person: AccessPerson, level: PermissionLevel) => void;
  onRemove?: (person: AccessPerson) => void;
}) {
  const owners = members.filter((member) => member.level === "owner").length;
  if (!members.length)
    return <FieldDescription>No one has a direct access grant.</FieldDescription>;
  return (
    <ul aria-label="People with access" className="grid min-w-0 gap-1">
      {members.map((member) => {
        const person = people.find((person) => person.entityId === member.actorEntityId);
        const onlyOwner = member.level === "owner" && owners === 1;
        const editable = !!person && !onlyOwner;
        return (
          <AccessRow
            key={member.actorEntityId}
            actor={actorIdentity(person ?? { name: "Unavailable member" })}
            meta={onlyOwner ? `Only ${ownerNoun}` : person?.email}
            level={labels[member.level]}
            levelControl={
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
              ) : undefined
            }
            disabled={pending}
            onRemove={editable && onRemove ? () => onRemove(person) : undefined}
          />
        );
      })}
    </ul>
  );
}
