import { useId } from "react";

import type { useRecordPeople } from "./record-people-directory";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { ActorPicker } from "@/components/records/properties/actor-picker";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { actorIdentity } from "@/lib/actors/identity";

export function RecordPersonField({
  directory,
  value,
  onValueChange,
  disabled,
}: {
  directory: ReturnType<typeof useRecordPeople>;
  value: string;
  onValueChange: (value: string) => void;
  disabled: boolean;
}) {
  const id = useId();
  const chosen = directory.people.find((person) => person.id === value);
  return (
    <Field>
      <FieldLabel htmlFor={id}>Person</FieldLabel>
      <ActorPicker
        actors={directory.people.map((person) => ({ ...person, entityId: person.id }))}
        value={value || null}
        onChange={(next) => onValueChange(next ?? "")}
        disabled={disabled || directory.pending || !!directory.error}
        searchLabel="Search people"
        placeholder="Search people"
        trigger={<Button id={id} type="button" variant="field" role="combobox" />}
      >
        {chosen && <ActorAvatar actor={actorIdentity(chosen)} size="xs" />}
        <span className="min-w-0 flex-1 truncate text-left">
          {chosen?.name ?? "Choose a person"}
        </span>
      </ActorPicker>
      {directory.pending && (
        <span role="status" aria-label="Loading workspace people">
          <SkeletonText width="12rem" />
        </span>
      )}
      <FormMessage
        error={directory.error}
        errorDescription="Couldn’t load workspace people. Close this dialog and try again."
      />
    </Field>
  );
}
