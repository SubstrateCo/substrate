import type { TableColumn } from "@substrate/contracts/tables/input";

import { useId } from "react";

import type { TableActor } from "../types";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { ActorSelect } from "@/components/people/actor-select";
import { PeoplePicker } from "@/components/people/people-picker";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { actorIdentity } from "@/lib/actors/identity";

/**
 * Edits a People cell with the shared people pickers: one person, or a searchable list of chosen
 * people. People who are no longer offered stay in the value, as they did before the edit.
 */
export function ActorCellEditor({
  column,
  value,
  actors,
  onChange,
}: {
  column: Extract<TableColumn, { type: "actor" }>;
  value: readonly string[];
  actors: readonly TableActor[];
  onChange: (value: string[]) => void;
}) {
  const id = useId();
  const offered = new Set(actors.map((actor) => actor.entityId));
  const kept = value.filter((actorId) => !offered.has(actorId));
  if (!column.multiple) {
    const current = actors.find((actor) => actor.entityId === value[0]);
    return (
      <Field>
        <FieldLabel htmlFor={id}>{column.name}</FieldLabel>
        <ActorSelect
          value={value[0] ?? null}
          actors={actors}
          unassigned="Not set"
          searchLabel="Search people"
          onChange={(next) => onChange(next ? [next] : [])}
          trigger={<Button id={id} type="button" variant="field" role="combobox" />}
        >
          {current && <ActorAvatar actor={actorIdentity(current)} size="xs" />}
          <span className="min-w-0 flex-1 truncate text-left">{current?.name ?? "Not set"}</span>
        </ActorSelect>
      </Field>
    );
  }
  const people = actors.map((actor) => ({
    id: actor.entityId,
    name: actor.name,
    email: actor.email,
    image: actor.image,
  }));
  return (
    <Field>
      <FieldLabel htmlFor={id}>{column.name}</FieldLabel>
      <PeoplePicker
        id={id}
        people={people}
        allowEmail={false}
        placeholder="Search people"
        value={people
          .filter((person) => value.includes(person.id))
          .map((person) => ({ email: person.email.toLowerCase(), person }))}
        onValueChange={(next) =>
          onChange([...kept, ...next.flatMap((recipient) => recipient.person?.id ?? [])])
        }
      />
    </Field>
  );
}
