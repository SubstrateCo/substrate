import { recordTypes, type EntityType, type RecordType } from "@substrate/contracts/records";

import type { ReactNode } from "react";

import { ActorPicker, type PickerActor } from "./actor-picker";
import { Property } from "@/components/layout/record-section";
import { ActorAvatar, ActorKindSuffix } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { actorIdentity, actorLabel } from "@/lib/actors/identity";

export function ActorProperty({
  kind,
  value,
  actors,
  onChange,
  action,
}: {
  kind: EntityType;
  value: string | null;
  actors: readonly PickerActor[];
  onChange?: (value: string | null) => void;
  action?: ReactNode;
}) {
  const record: RecordType = recordTypes[kind];
  const label = record.responsible?.label ?? "Responsible";
  const assigned = actors.find((actor) => actor.entityId === value);
  const actor = assigned && actorIdentity(assigned);
  const text = assigned?.name ?? (value ? "Former member" : "Unassigned");
  const content = (
    <span className="flex min-w-0 items-center gap-2">
      <ActorAvatar actor={actor} size="xs" />
      <span className={`truncate ${actor ? "" : "text-muted-foreground"}`}>{text}</span>
      <ActorKindSuffix actor={actor} />
    </span>
  );
  return (
    <Property label={label}>
      {onChange ? (
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <ActorPicker
            value={value}
            actors={actors}
            onChange={onChange}
            trigger={
              <Button
                type="button"
                variant="property"
                size="sm"
                role="combobox"
                aria-label={actorLabel(actor, `${label}: ${text}`)}
                className="-ml-2.5 max-w-full min-w-0"
              />
            }
          >
            {content}
          </ActorPicker>
          {action}
        </div>
      ) : (
        content
      )}
    </Property>
  );
}
