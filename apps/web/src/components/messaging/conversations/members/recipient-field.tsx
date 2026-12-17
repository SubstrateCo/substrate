import type { PickedRecipient } from "@substrate/contracts/people/picker";

import type { ComponentProps } from "react";

import type { useUnfinishedRecipient } from "./use-unfinished-recipient";
import { PeoplePicker } from "@/components/people/people-picker";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";

type RecipientFieldProps = Pick<
  ComponentProps<typeof PeoplePicker>,
  "people" | "agents" | "disabled" | "max"
> & {
  agentsOnly: boolean;
  allowEmail?: boolean;
  label?: string;
  unfinished: ReturnType<typeof useUnfinishedRecipient>;
  unfinishedMessage?: string;
  field: {
    state: {
      value: PickedRecipient[];
      meta: { isValid: boolean; errors: ComponentProps<typeof FieldError>["errors"] };
    };
    handleChange: (value: PickedRecipient[]) => void;
    handleBlur: () => void;
  };
};

export function RecipientField({
  field,
  label,
  unfinished,
  unfinishedMessage,
  agentsOnly,
  allowEmail = false,
  ...picker
}: RecipientFieldProps) {
  const { id, limitText, message, onPendingTextChange } = unfinished;
  const { value, meta } = field.state;
  const invalid = !meta.isValid || !!message;
  const errorId = `${id}-error`;
  let placeholder = "Search people and agents";
  if (agentsOnly) placeholder = "Search your agents";
  else if (allowEmail) placeholder = "Search people and agents, or type a partner’s email";
  return (
    <Field data-invalid={invalid}>
      {label ? (
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
      ) : (
        <div className="sr-only">
          <FieldLabel htmlFor={id}>{label ?? "People and agents"}</FieldLabel>
        </div>
      )}
      <PeoplePicker
        {...picker}
        id={id}
        value={value}
        people={agentsOnly ? [] : picker.people}
        placeholder={placeholder}
        allowEmail={allowEmail}
        limitText={limitText}
        invalid={invalid}
        describedBy={invalid ? errorId : undefined}
        onValueChange={field.handleChange}
        onPendingTextChange={onPendingTextChange}
        onBlur={field.handleBlur}
      />
      {invalid && (
        <FieldError id={errorId} errors={meta.errors}>
          {message && (unfinishedMessage ?? message)}
        </FieldError>
      )}
    </Field>
  );
}
