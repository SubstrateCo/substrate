import { useId, type ReactNode } from "react";

import { ParticipantsField } from "./participants-field";
import { interactionKindOptions, type InteractionForm } from "./use-interaction-form";
import { FormTextField } from "@/components/forms/form-text-field";
import { SelectField } from "@/components/forms/select-field";
import { changeField } from "@/lib/forms/change-field";

const defaultKinds = interactionKindOptions([
  "call",
  "meeting",
  "email",
  "message",
  "note",
  "other",
]);

/** Participants, kind, times and summary, each shown only when the dialog uses it. */
export function InteractionFormFields({
  form,
  participants = false,
  times = false,
  ended = times,
  endedDescription,
  kinds = defaultKinds,
  summaryLabel = "Summary",
  summaryDescription,
}: {
  form: InteractionForm;
  participants?: boolean;
  times?: boolean;
  ended?: boolean;
  endedDescription?: ReactNode;
  kinds?: ReturnType<typeof interactionKindOptions>;
  summaryLabel?: string;
  summaryDescription?: ReactNode;
}) {
  const id = useId();
  return (
    <>
      {participants && (
        <form.Field name="participants">
          {(field) => (
            <ParticipantsField
              value={field.state.value}
              onChange={(value) => changeField(field, value)}
            />
          )}
        </form.Field>
      )}
      {times && (
        <>
          <form.Field name="kind">
            {(field) => (
              <SelectField
                label="Kind"
                value={field.state.value}
                onChange={(value) => changeField(field, value)}
                onBlur={field.handleBlur}
                errors={field.state.meta.errors}
                options={kinds}
              />
            )}
          </form.Field>
          <form.Field name="occurredAt">
            {(field) => (
              <FormTextField
                field={field}
                id={`${id}-occurred`}
                label="Occurred at"
                type="datetime-local"
                aria-required
              />
            )}
          </form.Field>
          {ended && (
            <form.Field name="endedAt">
              {(field) => (
                <FormTextField
                  field={field}
                  id={`${id}-ended`}
                  label="Ended at (optional)"
                  type="datetime-local"
                  description={endedDescription}
                />
              )}
            </form.Field>
          )}
        </>
      )}
      <form.Field name="summary">
        {(field) => (
          <FormTextField
            field={field}
            id={`${id}-summary`}
            label={summaryLabel}
            multiline
            aria-required
            maxLength={10000}
            description={summaryDescription}
          />
        )}
      </form.Field>
    </>
  );
}
