import { permissionLevels, type PermissionLevel } from "@substrate/contracts/access/levels";
import type { PickedRecipient } from "@substrate/contracts/people/picker";

import { useState } from "react";

import { keepFocusOnPointerDown } from "@/components/feedback/keep-focus";
import { PendingButton } from "@/components/feedback/pending-button";
import { SelectField } from "@/components/forms/select-field";
import type { AccessPerson } from "@/components/people/access-list";
import { PeoplePicker } from "@/components/people/people-picker";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";

export function SharePeopleForm({
  id,
  people,
  recipients,
  onRecipientsChange,
  labels,
  pending,
  onReview,
}: {
  id: string;
  people: readonly AccessPerson[];
  recipients: PickedRecipient[];
  onRecipientsChange: (recipients: PickedRecipient[]) => void;
  labels: Record<PermissionLevel, string>;
  pending: boolean;
  onReview: (people: AccessPerson[], level: PermissionLevel) => void;
}) {
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [level, setLevel] = useState<PermissionLevel>("view");
  const selected = recipients.flatMap((recipient) => {
    const person = people.find((person) => person.entityId === recipient.person?.id);
    return person ? [person] : [];
  });
  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        if (text.trim()) {
          setInvalid(true);
          document.getElementById(id)?.focus();
          return;
        }
        if (selected.length) onReview(selected, level);
      }}
    >
      <Field data-invalid={invalid || undefined}>
        <FieldLabel htmlFor={id}>Add people</FieldLabel>
        <PeoplePicker
          id={id}
          people={people.map((person) => ({ ...person, id: person.entityId }))}
          allowEmail={false}
          value={recipients}
          onValueChange={onRecipientsChange}
          onPendingTextChange={(value) => {
            setText(value);
            setInvalid(false);
          }}
          placeholder="Search workspace people"
          disabled={pending}
          invalid={invalid}
          describedBy={invalid ? `${id}-error` : undefined}
        />
        {invalid && (
          <FieldError id={`${id}-error`}>
            Choose a person from the list, or clear your search.
          </FieldError>
        )}
      </Field>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-40">
          <SelectField
            label="Access"
            value={level}
            onChange={setLevel}
            options={permissionLevels.map((value) => ({ value, label: labels[value] }))}
            disabled={pending}
          />
        </div>
        <PendingButton
          type="submit"
          pending={pending}
          disabled={!selected.length && !text.trim()}
          onPointerDown={keepFocusOnPointerDown}
        >
          Review access
        </PendingButton>
      </div>
    </form>
  );
}
