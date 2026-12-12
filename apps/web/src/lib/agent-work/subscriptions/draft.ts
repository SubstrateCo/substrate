import { eventGroups, type ActivityField, type EventGroup } from "@substrate/contracts/activity";
import {
  subscriptionLimits,
  subscriptionConditionError,
  type OwnerCreateSubscriptionInput,
  type OwnerUpdateSubscriptionInput,
  type SubscriptionView,
} from "@substrate/contracts/agent-work";
import type { EntityType } from "@substrate/contracts/records";
import type { TaskStatus } from "@substrate/contracts/tasks";

import { z } from "zod";

export type CreatedScope = OwnerCreateSubscriptionInput["scope"];

/** The owner's form for a new or changed subscription. */
export type SubscriptionDraft = Pick<SubscriptionView, "instructions" | "includeAgents"> & {
  standing?: boolean;
  allowReport?: boolean;
  scope: CreatedScope;
  recordId: string;
  conversationId: string;
  threadId: string;
  recordTypes: EntityType[];
  events: EventGroup[];
  changedFields: ActivityField[];
  taskStatus: TaskStatus | null;
};

export type SubscriptionDraftField =
  | "record"
  | "conversation"
  | "thread"
  | "recordTypes"
  | "events"
  | "instructions";

export const blankSubscriptionDraft = (): SubscriptionDraft => ({
  scope: "record",
  recordId: "",
  conversationId: "",
  threadId: "",
  recordTypes: [],
  events: [...eventGroups],
  changedFields: [],
  taskStatus: null,
  instructions: "",
  includeAgents: false,
  standing: false,
  allowReport: false,
});

export const subscriptionDraft = (subscription: SubscriptionView): SubscriptionDraft => ({
  scope: subscription.scope === "responsible" ? "record" : subscription.scope,
  recordId: subscription.scopeRecord?.id ?? "",
  conversationId: subscription.scopeConversation?.id ?? "",
  threadId: subscription.scopeThreadId ?? "",
  recordTypes: subscription.entityTypes,
  events: subscription.groups,
  changedFields: subscription.changedFields,
  taskStatus: subscription.taskStatus ?? null,
  instructions: subscription.instructions,
  includeAgents: subscription.includeAgents,
  standing:
    subscription.scope === "responsible" || subscription.expiresAt
      ? undefined
      : (subscription.standing ?? false),
  allowReport: subscription.allowReport,
});

/** A conversation subscription's record-event kinds are fixed. */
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
  if (
    draft.scope === "conversation" &&
    draft.threadId.trim() &&
    !z.uuid().safeParse(draft.threadId.trim()).success
  )
    errors.thread = "Enter the root message’s ID, or leave it empty for the whole conversation.";
  if (hasEventChoice(draft.scope) && draft.events.length === 0)
    errors.events = "Choose at least one kind of change.";
  const conditionError = subscriptionConditionError({
    ...draft,
    groups: draft.events,
    entityTypes: draft.recordTypes,
  });
  if (conditionError && !errors.events) errors.events = conditionError;
  const instructions = draft.instructions.trim();
  if (!instructions && (!editing || draft.instructions !== editing.instructions))
    errors.instructions = "Say what it should do when something changes.";
  else if (instructions.length > subscriptionLimits.instructions)
    errors.instructions = `Keep instructions under ${subscriptionLimits.instructions.toLocaleString("en-US")} characters.`;
  return errors;
}

/** The create request's fields for a valid draft. */
export function subscriptionCreateFields(draft: SubscriptionDraft) {
  const common: Pick<
    OwnerCreateSubscriptionInput,
    "instructions" | "includeAgents" | "standing" | "allowReport" | "changedFields" | "taskStatus"
  > = {
    instructions: draft.instructions.trim(),
    includeAgents: draft.includeAgents,
  };
  if (draft.standing) common.standing = true;
  if (draft.standing && draft.allowReport) common.allowReport = true;
  if (draft.scope === "conversation") {
    const filter: Pick<OwnerCreateSubscriptionInput, "threadId"> = {};
    if (draft.threadId.trim()) filter.threadId = draft.threadId.trim();
    return { scope: draft.scope, conversationId: draft.conversationId, ...filter, ...common };
  }
  if (draft.changedFields.length) common.changedFields = draft.changedFields;
  if (draft.taskStatus) common.taskStatus = draft.taskStatus;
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
  if (
    subscription.scope === "conversation" &&
    (draft.threadId.trim() || null) !== subscription.scopeThreadId
  )
    changes.threadId = draft.threadId.trim() || null;
  const events = ordered(draft.events);
  if (
    subscription.scope !== "conversation" &&
    events.join() !== ordered(subscription.groups).join()
  )
    changes.events = events;
  if (subscription.scope !== "conversation") {
    if (draft.taskStatus !== (subscription.taskStatus ?? null))
      changes.taskStatus = draft.taskStatus;
    if (subscription.changedFields.toSorted().join() !== draft.changedFields.toSorted().join())
      changes.changedFields = draft.changedFields;
  }
  if (draft.instructions.trim() !== subscription.instructions.trim())
    changes.instructions = draft.instructions.trim();
  if (draft.includeAgents !== subscription.includeAgents)
    changes.includeAgents = draft.includeAgents;
  if (Boolean(draft.standing) !== Boolean(subscription.standing))
    changes.standing = Boolean(draft.standing);
  const allowReport = !!draft.standing && !!draft.allowReport;
  if (allowReport !== !!subscription.allowReport || (allowReport && Object.keys(changes).length))
    changes.allowReport = allowReport;
  return changes;
}
