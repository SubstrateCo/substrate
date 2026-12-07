import { eventGroups, type EventGroup } from "@substrate/contracts/activity";
import { subscriptionLimits } from "@substrate/contracts/agent-work";
import {
  hasEventChoice,
  subscriptionDraftErrors,
  type SubscriptionDraft,
} from "@substrate/contracts/agent-work/presentation/subscriptions/draft";
import {
  eventGroupDescriptions,
  eventGroupLabels,
  subscribableContainerKinds,
  subscribableContainerLabel,
  subscribableRecordKinds,
  subscribableTypes,
  subscriptionScopeOptions,
} from "@substrate/contracts/agent-work/presentation/subscriptions/subscriptions";
import { recordTypes, type EntityType } from "@substrate/contracts/records";

import { useState } from "react";
import { View } from "react-native";

import { SubscriptionConversationPicker, SubscriptionRecordPicker } from "./pickers";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { useMessagingApps } from "@/features/messaging/queries/use-reference-search";
import { SelectField, SwitchField, TextField } from "@/features/records/ui/fields";
import { FormSheet } from "@/features/records/ui/sheet";
import { cn } from "@/lib/utils";
import { Check } from "lucide-react-native";

const toggle = <T,>(values: readonly T[], value: T) =>
  values.includes(value) ? values.filter((item) => item !== value) : [...values, value];

function CheckRow({
  label,
  description,
  checked,
  onPress,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      role="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      accessibilityHint={description}
      pressScale={false}
      onPress={() => {
        haptic("selection");
        onPress();
      }}
      className="min-h-11 flex-row items-start gap-3 py-2"
    >
      <View
        className={cn(
          "mt-0.5 size-4 items-center justify-center rounded-[4px] border",
          checked ? "border-primary bg-primary" : "border-control-border",
        )}
      >
        {checked ? <Icon as={Check} className="size-3 text-primary-foreground" /> : null}
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-sm font-medium">{label}</Text>
        {description ? <Text className="text-xs text-muted-foreground">{description}</Text> : null}
      </View>
    </Pressable>
  );
}

/** A new or changed subscription: what it listens to, which changes, and what to do. */
export function SubscriptionEditor({
  organizationId,
  agentName,
  editing,
  initial,
  pending,
  error,
  onSave,
  onClose,
}: {
  organizationId: string;
  agentName: string;
  editing?: { name: string; instructions: string };
  initial: SubscriptionDraft;
  pending: boolean;
  error?: unknown;
  onSave: (draft: SubscriptionDraft) => void;
  onClose: () => void;
}) {
  const apps = useMessagingApps(organizationId);
  const [draft, setDraft] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const errors = submitted ? subscriptionDraftErrors(draft, editing) : {};
  const change = (changes: Partial<SubscriptionDraft>) =>
    setDraft((current) => ({ ...current, ...changes }));
  const types = subscribableTypes.filter((type) => apps.entityEnabled(type));
  return (
    <FormSheet
      title={editing ? `Edit ${editing.name}` : "New subscription"}
      description={
        editing
          ? undefined
          : `${agentName} hears about the changes you choose and handles them in the background.`
      }
      saveLabel={editing ? "Save" : "Create subscription"}
      snapPoints={["88%"]}
      dirty={JSON.stringify(draft) !== JSON.stringify(initial)}
      pending={pending}
      error={error}
      onClose={onClose}
      onSave={() => {
        setSubmitted(true);
        if (!Object.keys(subscriptionDraftErrors(draft, editing)).length && !pending) onSave(draft);
      }}
    >
      {!editing ? (
        <View className="gap-3">
          <SelectField
            label="Listen to"
            value={draft.scope}
            choices={[...subscriptionScopeOptions]}
            disabled={pending}
            onChange={(scope) => change({ scope, recordId: "", conversationId: "" })}
          />
          {draft.scope === "type" ? (
            <View accessibilityLabel="Record types">
              {types.map((type: EntityType) => (
                <CheckRow
                  key={type}
                  label={recordTypes[type].plural}
                  checked={draft.recordTypes.includes(type)}
                  onPress={() => change({ recordTypes: toggle(draft.recordTypes, type) })}
                />
              ))}
            </View>
          ) : null}
          {draft.scope === "conversation" ? (
            <SubscriptionConversationPicker
              organizationId={organizationId}
              value={draft.conversationId}
              disabled={pending}
              onChange={(conversationId) => change({ conversationId })}
            />
          ) : null}
          {draft.scope === "record" || draft.scope === "container" ? (
            <SubscriptionRecordPicker
              key={draft.scope}
              organizationId={organizationId}
              kinds={
                draft.scope === "record" ? subscribableRecordKinds : subscribableContainerKinds
              }
              label={draft.scope === "record" ? "Record" : subscribableContainerLabel}
              value={draft.recordId}
              disabled={pending}
              onChange={(recordId) => change({ recordId })}
            />
          ) : null}
          {[errors.record, errors.conversation, errors.recordTypes].flatMap((message) =>
            message ? (
              <Text key={message} className="text-xs text-destructive">
                {message}
              </Text>
            ) : (
              []
            ),
          )}
        </View>
      ) : null}
      {hasEventChoice(draft.scope) ? (
        <View className="gap-1">
          <Text className="text-sm font-medium" accessibilityRole="header">
            Changes to hear about
          </Text>
          {eventGroups.map((group: EventGroup) => (
            <CheckRow
              key={group}
              label={eventGroupLabels[group]}
              description={eventGroupDescriptions[group]}
              checked={draft.events.includes(group)}
              onPress={() => change({ events: toggle(draft.events, group) })}
            />
          ))}
          {errors.events ? <Text className="text-xs text-destructive">{errors.events}</Text> : null}
        </View>
      ) : null}
      <TextField
        label="What should it do?"
        multiline
        maxLength={subscriptionLimits.instructions}
        placeholder="For example: Tell me when it’s blocked or its due date moves."
        value={draft.instructions}
        error={errors.instructions}
        onChange={(instructions) => change({ instructions })}
      />
      <SwitchField
        label={
          draft.scope === "conversation"
            ? "Also hear messages from other agents"
            : "Also hear changes made by other agents"
        }
        description={
          draft.scope === "conversation"
            ? `${agentName} never hears its own messages. When this is off, it hears only messages from people.`
            : `${agentName} never hears about its own changes.`
        }
        checked={draft.includeAgents}
        onChange={(includeAgents) => change({ includeAgents })}
      />
    </FormSheet>
  );
}
