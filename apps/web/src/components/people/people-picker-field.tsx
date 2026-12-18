import type { ComponentProps } from "react";

import { PeoplePicker } from "@/components/people/people-picker";
import type { useUnfinishedRecipient } from "@/components/people/use-unfinished-recipient";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";

export function PeoplePickerField({
  label,
  hiddenLabel,
  unfinished,
  unfinishedMessage,
  errors,
  invalid: fieldInvalid,
  ...picker
}: Omit<
  ComponentProps<typeof PeoplePicker>,
  "id" | "limitText" | "invalid" | "describedBy" | "onPendingTextChange"
> & {
  label: string;
  hiddenLabel?: boolean;
  unfinished: ReturnType<typeof useUnfinishedRecipient>;
  unfinishedMessage?: string;
  errors?: ComponentProps<typeof FieldError>["errors"];
  invalid?: boolean;
}) {
  const { id, limitText, message, onPendingTextChange } = unfinished;
  const invalid = !!fieldInvalid || !!message;
  const errorId = `${id}-error`;
  return (
    <Field data-invalid={invalid || undefined}>
      {hiddenLabel ? (
        <div className="sr-only">
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
        </div>
      ) : (
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
      )}
      <PeoplePicker
        {...picker}
        id={id}
        limitText={limitText}
        invalid={invalid}
        describedBy={invalid ? errorId : undefined}
        onPendingTextChange={onPendingTextChange}
      />
      {invalid && (
        <FieldError id={errorId} errors={errors}>
          {message && (unfinishedMessage ?? message)}
        </FieldError>
      )}
    </Field>
  );
}
