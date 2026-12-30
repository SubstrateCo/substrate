import type { PickedRecipient } from "@substrate/contracts/people/picker";

import type { ComponentProps } from "react";

import { PeoplePickerField } from "@/components/people/people-picker-field";

type PickerProps = ComponentProps<typeof PeoplePickerField>;
type RecipientFieldProps = Pick<
  PickerProps,
  "people" | "agents" | "disabled" | "max" | "allowEmail" | "unfinished" | "unfinishedMessage"
> & {
  agentsOnly: boolean;
  label?: string;
  field: {
    state: {
      value: PickedRecipient[];
      meta: { isValid: boolean; errors: PickerProps["errors"] };
    };
    handleChange: PickerProps["onValueChange"];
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
