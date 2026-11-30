import { permissionLabels } from "@substrate/contracts/access/levels";
import type { PermissionLevel } from "@substrate/contracts/access/levels";

import { projectPermissionOptions, type ProjectDetail } from "../../types";
import { OptionSelect } from "@/components/forms/option-select";
import { AccessRow } from "@/components/people/access-row";
import { actorIdentity, actorKindLabel } from "@/lib/actors/identity";

export function ProjectMemberRow(
  props: {
    member: ProjectDetail["members"][number];
    pending: boolean;
  } & (
    | { editable: true; onChange: (level: PermissionLevel) => void; onRemove: () => void }
    | {
        editable: false;
        note?: string;
      }
  ),
) {
  const { member, pending } = props;
  const actor = actorIdentity(member);
  return (
    <AccessRow
      actor={actor}
      meta={
        <>
          {actorKindLabel(actor)}
          {!props.editable && props.note && ` · ${props.note}`}
        </>
      }
      level={permissionLabels[member.level]}
      levelControl={
        props.editable ? (
          <OptionSelect
            value={member.level}
            disabled={pending}
            options={projectPermissionOptions}
            onChange={(next) => {
              if (next !== member.level) props.onChange(next);
            }}
            trigger={{
              size: "sm",
              variant: "ghost",
              "aria-label": `${member.name} permission`,
              className: "w-30",
            }}
            content={{ position: "popper", align: "end" }}
          />
        ) : undefined
      }
      disabled={pending}
      onRemove={props.editable ? props.onRemove : undefined}
    />
  );
}
