import {
  activityFieldLabels,
  activityFields,
  type ActivityField,
} from "@substrate/contracts/activity";
import { taskLinkRelations } from "@substrate/contracts/tasks/links";

import { useQuery } from "@tanstack/react-query";

import { useId } from "react";

import { OptionSelect } from "@/components/forms/option-select";
import { SearchableSelect, SearchableSelectItem } from "@/components/forms/searchable-select";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { Button } from "@/components/ui/button";
import { CommandGroup } from "@/components/ui/command";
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
      <SearchableSelect
        disabled={disabled}
        trigger={<Button id={id} type="button" variant="field" role="combobox" />}
        triggerContent={
          <span className="truncate">
            {value.length ? value.map(fieldLabel).join(", ") : "Any material field"}
          </span>
        }
        searchLabel="Search fields"
        empty="No matching fields."
        footer={
          <Button
            type="button"
            variant="property"
            size="sm"
            disabled={!value.length}
            onClick={() => onChange([])}
          >
            Clear selection
          </Button>
        }
      >
        <CommandGroup>
          {fields.map((field) => {
            const selected = value.includes(field);
            return (
              <SearchableSelectItem
                key={field}
                value={fieldLabel(field)}
                selected={selected}
                onSelect={() =>
                  onChange(selected ? value.filter((item) => item !== field) : [...value, field])
                }
              >
                {fieldLabel(field)}
              </SearchableSelectItem>
            );
          })}
        </CommandGroup>
      </SearchableSelect>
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
