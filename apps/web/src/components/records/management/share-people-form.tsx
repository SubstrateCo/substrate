import { permissionLevels, type PermissionLevel } from "@substrate/contracts/access/levels";
import type { PickedRecipient } from "@substrate/contracts/people/picker";

import { useForm } from "@tanstack/react-form";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { keepFocusOnPointerDown } from "@/components/feedback/dialogs/keep-focus";
import { SelectField } from "@/components/forms/select-field";
import { useUnfinishedRecipient } from "@/components/messaging/conversations/members/use-unfinished-recipient";
import type { AccessPerson } from "@/components/people/access-list";
import { PeoplePicker } from "@/components/people/people-picker";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";

type ShareFormValues = { level: PermissionLevel };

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
  const unfinished = useUnfinishedRecipient(id);
  const invalid = !!unfinished.message;
  const selected = recipients.flatMap((recipient) => {
    const person = people.find((person) => person.entityId === recipient.person?.id);
    return person ? [person] : [];
  });
  const defaultValues: ShareFormValues = { level: "view" };
  const form = useForm({
    defaultValues,
    onSubmit: ({ value }) => {
      if (pending || unfinished.refuse()) return;
      if (selected.length) onReview(selected, value.level);
    },
  });
  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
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
          onPendingTextChange={unfinished.onPendingTextChange}
          placeholder="Search people"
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
          <form.Field name="level">
            {(field) => (
              <SelectField
                label="Access"
                value={field.state.value}
                onChange={(value) => field.handleChange(value)}
                options={permissionLevels.map((value) => ({ value, label: labels[value] }))}
                disabled={pending}
              />
            )}
          </form.Field>
        </div>
        {selected.length > 0 && (
          <p role="status" className="flex h-8 items-center text-sm text-muted-foreground">
            {selected.length} chosen
          </p>
        )}
        <PendingButton
          type="submit"
          pending={pending}
          disabled={!selected.length && !unfinished.pendingText.trim()}
          onPointerDown={keepFocusOnPointerDown}
        >
          Review access
        </PendingButton>
      </div>
    </form>
  );
}
