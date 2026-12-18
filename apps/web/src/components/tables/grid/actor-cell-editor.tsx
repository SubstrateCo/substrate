import type { TableColumn } from "@substrate/contracts/tables/input";

import { useId } from "react";

import type { TableActor } from "../types";
import { ActorSelectField } from "@/components/people/actor-select-field";
import { PeoplePicker } from "@/components/people/people-picker";
import { Field, FieldLabel } from "@/components/ui/field";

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
    return (
      <ActorSelectField
        label={column.name}
        placeholder="Not set"
        value={value[0] ?? null}
        actors={actors}
        unassigned="Not set"
        searchLabel="Search people"
        onChange={(next) => onChange(next ? [next] : [])}
      />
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
