import type { ContextEntityType } from "@substrate/contracts/context/input";
import { conversationName } from "@substrate/contracts/messaging/conversations";
import { recordTypes } from "@substrate/contracts/records";

import { useState } from "react";

import { useConversations } from "@/features/messaging/queries/conversations/use-conversations";
import {
  useContextSearch,
  useMessagingApps,
} from "@/features/messaging/queries/use-reference-search";
import { SelectField } from "@/features/records/ui/fields";

/** A record of the given kinds, found by searching the records the owner can open. */
export function SubscriptionRecordPicker({
  organizationId,
  kinds,
  label,
  value,
  disabled,
  error,
  onChange,
}: {
  organizationId: string;
  kinds: readonly ContextEntityType[];
  label: string;
  value: string;
  disabled?: boolean;
  error?: string;
  onChange: (recordId: string) => void;
}) {
  const apps = useMessagingApps(organizationId);
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<{ value: string; label: string }>();
  const searchable = kinds.filter((kind) => apps.entityEnabled(kind));
  const result = useContextSearch(
    organizationId,
    search,
    apps.ready && searchable.length > 0,
    (query) => ({
      organizationId,
      query,
      kinds: searchable,
      limit: 20,
    }),
  );
  const choices: { value: string; label: string; description?: string }[] = result.rows.map(
    (row) => {
      const kind = kinds.find((item) => item === row.kind);
      const type = kind ? recordTypes[kind].label : undefined;
      return {
        value: row.id,
        label: row.title,
        description: [type, row.locationTitle].filter(Boolean).join(" · ") || undefined,
      };
    },
  );
  if (chosen && chosen.value === value && !choices.some((choice) => choice.value === value))
    choices.unshift(chosen);
  return (
    <SelectField
      label={label}
      value={value || null}
      choices={choices}
      placeholder={`Search ${label.toLowerCase()}`}
      disabled={disabled}
      description={error}
      searchable
      search={search}
      onSearch={setSearch}
      loading={result.loading}
      onChange={(next) => {
        const option = choices.find((choice) => choice.value === next);
        if (option) setChosen({ value: option.value, label: option.label });
        onChange(next);
      }}
    />
  );
}

/** The owner's channels and groups, which a conversation subscription can listen in. */
export function SubscriptionConversationPicker({
  organizationId,
  value,
  disabled,
  onChange,
}: {
  organizationId: string;
  value: string;
  disabled?: boolean;
  onChange: (conversationId: string) => void;
}) {
  const conversations = useConversations(organizationId);
  const choices = (conversations.data ?? []).filter(
    (conversation) => conversation.kind === "channel" || conversation.kind === "group",
  );
  let placeholder = "Choose a channel or group";
  if (conversations.isPending) placeholder = "Loading conversations…";
  else if (conversations.error) placeholder = "Couldn't load conversations";
  else if (!choices.length) placeholder = "No channels or groups";
  return (
    <SelectField
      label="Channel or group"
      value={value || null}
      placeholder={placeholder}
      disabled={disabled || !choices.length}
      choices={choices.map((conversation) => ({
        value: conversation.id,
        label:
          conversation.kind === "channel"
            ? `#${conversationName(conversation)}`
            : conversationName(conversation),
      }))}
      onChange={onChange}
    />
  );
}
