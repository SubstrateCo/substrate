import type { ComponentProps } from "react";

import { LabeledField } from "@/components/forms/labeled-field";
import { PeoplePicker } from "@/components/people/people-picker";
import type { useUnfinishedRecipient } from "@/components/people/use-unfinished-recipient";
import type { FieldError } from "@/components/ui/field";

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
  return (
    <LabeledField
      id={id}
      label={label}
      hideLabel={hiddenLabel}
      invalid={invalid}
      errors={errors}
      errorMessage={message && (unfinishedMessage ?? message)}
      renderControl={({ id: controlId, invalid: isInvalid, describedBy }) => (
        <PeoplePicker
          {...picker}
          id={controlId}
          limitText={limitText}
          invalid={isInvalid}
          describedBy={describedBy}
          onPendingTextChange={onPendingTextChange}
        />
      )}
    />
  );
}
