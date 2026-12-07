import { eventGroups, type EventGroup } from "@substrate/contracts/activity";
import {
  subscriptionLimits,
  type OwnerCreateSubscriptionInput,
  type OwnerUpdateSubscriptionInput,
  type SubscriptionView,
} from "@substrate/contracts/agent-work";
import type { EntityType } from "@substrate/contracts/records";

export type CreatedScope = OwnerCreateSubscriptionInput["scope"];

/** The owner's form for a new or changed subscription. */
export type SubscriptionDraft = Pick<SubscriptionView, "instructions" | "includeAgents"> & {
  scope: CreatedScope;
  recordId: string;
  conversationId: string;
  recordTypes: EntityType[];
  events: EventGroup[];
};

export type SubscriptionDraftField =
  | "record"
  | "conversation"
  | "recordTypes"
  | "events"
  | "instructions";

export const blankSubscriptionDraft = (): SubscriptionDraft => ({
  scope: "record",
  recordId: "",
  conversationId: "",
  recordTypes: [],
  events: [...eventGroups],
  instructions: "",
  includeAgents: false,
});

export const subscriptionDraft = (subscription: SubscriptionView): SubscriptionDraft => ({
  scope: subscription.scope === "responsible" ? "record" : subscription.scope,
  recordId: subscription.scopeRecord?.id ?? "",
  conversationId: subscription.scopeConversation?.id ?? "",
  recordTypes: subscription.entityTypes,
  events: subscription.groups,
  instructions: subscription.instructions,
  includeAgents: subscription.includeAgents,
});

/** A conversation subscription hears every new message; its event kinds are fixed. */
export const hasEventChoice = (scope: CreatedScope) => scope !== "conversation";

/** Groups in their stable order, so a changed order is not a change. */
const ordered = (groups: readonly EventGroup[]) =>
  eventGroups.filter((group) => groups.includes(group));

/**
 * Field errors for a draft. Without `editing`, the draft creates a subscription and must name
 * its target. An edit keeps its target, and empty instructions block it only when changed, so
 * the built-in subscription stays editable.
 */
export function subscriptionDraftErrors(
  draft: SubscriptionDraft,
  editing?: Pick<SubscriptionView, "instructions">,
): Partial<Record<SubscriptionDraftField, string>> {
  const errors: Partial<Record<SubscriptionDraftField, string>> = {};
  if (!editing && draft.scope === "record" && !draft.recordId) errors.record = "Choose a record.";
  if (!editing && draft.scope === "container" && !draft.recordId)
    errors.record = "Choose what to listen in.";
  if (!editing && draft.scope === "type" && draft.recordTypes.length === 0)
    errors.recordTypes = "Choose at least one record type.";
  if (!editing && draft.scope === "conversation" && !draft.conversationId)
    errors.conversation = "Choose a channel or group.";
  if (hasEventChoice(draft.scope) && draft.events.length === 0)
    errors.events = "Choose at least one kind of change.";
  const instructions = draft.instructions.trim();
  if (!instructions && (!editing || draft.instructions !== editing.instructions))
    errors.instructions = "Say what it should do when something changes.";
  else if (instructions.length > subscriptionLimits.instructions)
    errors.instructions = `Keep instructions under ${subscriptionLimits.instructions.toLocaleString("en-US")} characters.`;
  return errors;
}

/** The create request's fields for a valid draft. */
export function subscriptionCreateFields(draft: SubscriptionDraft) {
  const common = { instructions: draft.instructions.trim(), includeAgents: draft.includeAgents };
  if (draft.scope === "conversation")
    return { scope: draft.scope, conversationId: draft.conversationId, ...common };
  return {
    scope: draft.scope,
    ...(draft.scope === "type" ? { recordTypes: draft.recordTypes } : { recordId: draft.recordId }),
    events: ordered(draft.events),
    ...common,
  };
}

/** Only the fields the owner changed. Empty when nothing changed. */
export function subscriptionChanges(
  subscription: SubscriptionView,
  draft: SubscriptionDraft,
): Partial<OwnerUpdateSubscriptionInput["changes"]> {
  const changes: Partial<OwnerUpdateSubscriptionInput["changes"]> = {};
  const events = ordered(draft.events);
  if (
    subscription.scope !== "conversation" &&
    events.join() !== ordered(subscription.groups).join()
  )
    changes.events = events;
  if (draft.instructions.trim() !== subscription.instructions.trim())
    changes.instructions = draft.instructions.trim();
  if (draft.includeAgents !== subscription.includeAgents)
    changes.includeAgents = draft.includeAgents;
  return changes;
}
