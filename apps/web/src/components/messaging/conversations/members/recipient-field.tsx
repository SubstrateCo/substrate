import type { PickedRecipient } from "@substrate/contracts/people/picker";

import type { ComponentProps } from "react";

import { PeoplePicker } from "@/components/people/people-picker";
import { PeoplePickerField } from "@/components/people/people-picker-field";
import type { useUnfinishedRecipient } from "@/components/people/use-unfinished-recipient";
import { FieldError } from "@/components/ui/field";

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
  const { value, meta } = field.state;
  let placeholder = "Search people and agents";
  if (agentsOnly) placeholder = "Search your agents";
  else if (allowEmail) placeholder = "Search people and agents, or type a partner’s email";
  return (
    <PeoplePickerField
      {...picker}
      label={label ?? "People and agents"}
      hiddenLabel={!label}
      unfinished={unfinished}
      unfinishedMessage={unfinishedMessage}
      errors={meta.errors}
      invalid={!meta.isValid}
      value={value}
      people={agentsOnly ? [] : picker.people}
      placeholder={placeholder}
      allowEmail={allowEmail}
      onValueChange={field.handleChange}
      onBlur={field.handleBlur}
    />
  );
}
