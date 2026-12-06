import { useQuery } from "@tanstack/react-query";

import { useId } from "react";

import { OptionSelect } from "@/components/forms/option-select";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { Field, FieldLabel } from "@/components/ui/field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { conversationTextLabel } from "@/lib/messaging/conversations";
import { conversationsQueryOptions } from "@/queries/messaging/options";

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
        trigger={{ id: fieldId, className: "w-full" }}
        placeholder={placeholder}
      />
    </Field>
  );
}
