import { eventGroups, type EventGroup } from "@substrate/contracts/activity";
import type {
  SubscriptionCreator,
  SubscriptionFigures,
  SubscriptionLevel,
  SubscriptionView,
} from "@substrate/contracts/agent-work";
import { contextEntityTypes, type ContextEntityType } from "@substrate/contracts/context/input";
import {
  entityTypes,
  recordTypes,
  type EntityType,
  type RecordType,
} from "@substrate/contracts/records";

export const hiddenSubscriptionRecord = "A record you can’t open";

export const eventGroupLabels: Record<EventGroup, string> = {
  lifecycle: "Created or archived",
  responsibility: "Responsibility changes",
  progress: "Status or stage",
  content: "Field edits",
  related: "Links and follow-ups",
  comments: "Comments",
};

export const subscriptionLevelLabels: Record<SubscriptionLevel, string> = {
  observe: "Watch only",
  report: "Report",
  propose: "Propose changes",
  act: "Act",
};

/** One line for the owner about what a level lets the agent do. */
export const subscriptionLevelDescriptions: Record<SubscriptionLevel, string> = {
  observe: "Reads what changed and keeps notes. It doesn’t message you or change records.",
  report: "Can message you about what changed. It doesn’t change records.",
  propose: "Can message you and suggest record changes. Each change waits for your approval.",
  act: "Can message you and change records on its own, as in its other background work.",
};

export function subscriptionStatusLabel(
  subscription: Pick<SubscriptionView, "status" | "pauseReason">,
) {
  if (subscription.status === "active") return "Active";
  return subscription.pauseReason === "quiet" ? "Paused · quiet" : "Paused";
}

export function subscriptionCreatorLabel(createdBy: SubscriptionCreator, agentName: string) {
  if (createdBy === "owner") return "Added by you";
  if (createdBy === "agent") return `Added by ${agentName}`;
  return "Built in";
}

const list = new Intl.ListFormat("en-US", { type: "conjunction" });

/** The record types a type scope names, as running text: "All tasks and deals". */
export function describeRecordTypes(types: readonly EntityType[]) {
  return `All ${list.format(types.map((type) => recordTypes[type].plural.toLowerCase()))}`;
}

/** The events a subscription listens for, as running text. */
export function describeEventGroups(groups: readonly EventGroup[]) {
  if (eventGroups.every((group) => groups.includes(group))) return "All changes";
  return list.format(
    eventGroups
      .filter((group) => groups.includes(group))
      .map((group, index) => {
        const label = eventGroupLabels[group];
        return index === 0 ? label : label.toLowerCase();
      }),
  );
}

/** What a subscription listens to, for its row title. */
export type SubscriptionTarget =
  | { kind: "record" | "container"; record: { id: string; entityType: EntityType; title: string } }
  | { kind: "hidden"; text: string }
  | { kind: "text"; text: string };

export function subscriptionTarget(
  subscription: Pick<SubscriptionView, "scope" | "scopeRecord" | "entityTypes">,
): SubscriptionTarget {
  const { scope, scopeRecord } = subscription;
  if (scope === "responsible") return { kind: "text", text: "Records it is responsible for" };
  if (scope === "type")
    return { kind: "text", text: describeRecordTypes(subscription.entityTypes) };
  if (!scopeRecord || scopeRecord.title === null)
    return {
      kind: "hidden",
      text:
        scope === "container"
          ? `Everything in ${lowerFirst(hiddenSubscriptionRecord)}`
          : hiddenSubscriptionRecord,
    };
  return { kind: scope, record: { ...scopeRecord, title: scopeRecord.title } };
}

/** The target as plain text, for labels of a subscription's controls. */
export function subscriptionTargetText(target: SubscriptionTarget) {
  if (target.kind === "hidden" || target.kind === "text") return target.text;
  return target.kind === "container" ? `Everything in ${target.record.title}` : target.record.title;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const count = (value: number, one: string, many: string) =>
  `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`;

/** What a subscription did: events it heard, and turns it ran in the last 30 days. */
export function describeSubscriptionFigures(figures: SubscriptionFigures) {
  return [
    count(figures.eventsMatched, "event", "events"),
    `${count(figures.turns, "run", "runs")} in 30 days`,
    ...(figures.eventsSkipped
      ? [`${count(figures.eventsSkipped, "event", "events")} over the daily limit`]
      : []),
  ];
}

export type SubscriptionGroup = "active" | "paused";

const time = (value: string | null) => (value ? Date.parse(value) : Number.NEGATIVE_INFINITY);

/**
 * Active subscriptions first, then paused ones. Inside a group, the built-in subscription comes
 * first, then the one with the newest event, then the newest.
 */
function bySubscriptionOrder(a: SubscriptionView, b: SubscriptionView) {
  const builtIn = Number(b.createdBy === "system") - Number(a.createdBy === "system");
  return (
    builtIn ||
    time(b.lastEventAt) - time(a.lastEventAt) ||
    time(b.createdAt) - time(a.createdAt) ||
    a.id.localeCompare(b.id)
  );
}

export function groupSubscriptions(subscriptions: readonly SubscriptionView[]) {
  return (["active", "paused"] as const).flatMap((group) => {
    const items = subscriptions.filter((subscription) => subscription.status === group);
    return items.length ? [{ group, subscriptions: items.sort(bySubscriptionOrder) }] : [];
  });
}

/** Record types an owner can subscribe to by type. */
export const subscribableTypes = entityTypes.filter((type) => type !== "actor");

/** Record types that people find with the record picker. */
export const subscribableRecordKinds: readonly ContextEntityType[] = contextEntityTypes;

/** Types that hold other records, so "everything in" one means something. */
export const subscribableContainerKinds: readonly ContextEntityType[] = contextEntityTypes.filter(
  (type) => entityTypes.some((child) => recordTypeParent(child) === type),
);

function recordTypeParent(type: EntityType): EntityType | undefined {
  const rule: RecordType = recordTypes[type];
  return rule.parent;
}
