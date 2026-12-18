import {
  activityFieldLabels,
  activityFields,
  type ActivityField,
} from "@substrate/contracts/activity";
import { taskLinkRelations } from "@substrate/contracts/tasks/links";

import { useQuery } from "@tanstack/react-query";

import { useId } from "react";

import { OptionSelect } from "@/components/forms/option-select";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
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
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { conversationTextLabel } from "@/lib/messaging/conversations";
import { conversationsQueryOptions } from "@/queries/messaging/options";

const fields = activityFields.filter(
  (field) => !taskLinkRelations.some((relation) => relation === field),
);
const fieldLabel = (field: ActivityField) => activityFieldLabels[field];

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
        itemToStringLabel={fieldLabel}
        value={value}
        onValueChange={onChange}
        disabled={disabled}
      >
        <ComboboxTrigger render={<Button id={id} type="button" variant="field" role="combobox" />}>
          <span className="truncate">
            {value.length ? value.map(fieldLabel).join(", ") : "Any material field"}
          </span>
        </ComboboxTrigger>
        <ComboboxContent>
          <ComboboxSearch aria-label="Search fields" placeholder="Search fields" />
          <ComboboxEmpty>No matching fields.</ComboboxEmpty>
          <ComboboxList>
            {(field: ActivityField) => (
              <ComboboxItem key={field} value={field}>
                {fieldLabel(field)}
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

/** The owner's channels and groups, which a conversation subscription can listen in. */
export function SubscriptionConversationPicker({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled?: boolean;
  onChange: (conversationId: string) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const fieldId = useId();
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const choices = (conversations.data ?? []).filter(
    (conversation) => conversation.kind === "channel" || conversation.kind === "group",
  );
  let placeholder = "Choose a channel or group";
  if (conversations.isPending) placeholder = "Loading conversations…";
  else if (conversations.error) placeholder = "Couldn’t load conversations";
  else if (!choices.length) placeholder = "No channels or groups";
  return (
    <Field>
      <FieldLabel htmlFor={fieldId}>Channel or group</FieldLabel>
      <OptionSelect
        value={value || undefined}
        onChange={onChange}
        disabled={disabled || !choices.length}
        options={choices.map((conversation) => ({
          value: conversation.id,
          label: conversationTextLabel(conversation),
          icon: <ConversationKindIcon kind={conversation.kind} private={conversation.private} />,
        }))}
        trigger={{ id: fieldId, width: "fill" }}
        placeholder={placeholder}
      />
    </Field>
  );
}
