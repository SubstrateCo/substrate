import {
  activityFields,
  activityFieldLabels,
  type ActivityField,
} from "@substrate/contracts/activity";
import { taskLinkRelations } from "@substrate/contracts/tasks/links";

import { useId } from "react";

import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxSearch,
  ComboboxTrigger,
} from "@/components/ui/combobox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";

const fields = activityFields.filter(
  (field) => !taskLinkRelations.some((relation) => relation === field),
);
const label = (field: ActivityField) => activityFieldLabels[field];

export function SubscriptionFields({
  value,
  onChange,
  disabled,
}: {
  value: ActivityField[];
  onChange: (fields: ActivityField[]) => void;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>Field edits</FieldLabel>
      <Combobox
        multiple
        items={fields}
        itemToStringLabel={label}
        value={value}
        onValueChange={onChange}
        disabled={disabled}
      >
        <ComboboxTrigger render={<Button id={id} type="button" variant="field" role="combobox" />}>
          <span className="truncate">
            {value.length ? value.map(label).join(", ") : "Any material field"}
          </span>
        </ComboboxTrigger>
        <ComboboxContent>
          <ComboboxSearch aria-label="Search fields" placeholder="Search fields" />
          <ComboboxEmpty>No matching fields.</ComboboxEmpty>
          <ComboboxList>
            {(field: ActivityField) => (
              <ComboboxItem key={field} value={field}>
                {label(field)}
              </ComboboxItem>
            )}
          </ComboboxList>
          <Button
            type="button"
            variant="property"
            size="sm"
            disabled={!value.length}
            onClick={() => onChange([])}
          >
            Clear selection
          </Button>
        </ComboboxContent>
      </Combobox>
      <FieldDescription>
        Match edits to any selected field. Other event types still match separately.
      </FieldDescription>
    </Field>
  );
}
