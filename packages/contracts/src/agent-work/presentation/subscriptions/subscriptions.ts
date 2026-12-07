import { eventGroups, type EventGroup } from "../../../activity/activity";
import { contextEntityTypes, type ContextEntityType } from "../../../context/input";
import { formatDateTime } from "../../../format/date";
import {
  entityTypes,
  recordTypes,
  type EntityType,
  type RecordType,
} from "../../../records/registry";
import {
  subscriptionTiming,
  type SubscriptionCreator,
  type SubscriptionFigures,
  type SubscriptionView,
} from "../../index";
import { hiddenConversation } from "../hidden-records";

export const hiddenSubscriptionRecord = "A record you can’t open";

export const eventGroupLabels: Record<EventGroup, string> = {
  lifecycle: "Created or archived",
  responsibility: "Responsibility changes",
  progress: "Status or stage",
  content: "Field edits",
  related: "Links and follow-ups",
  comments: "Comments",
};

export const eventGroupDescriptions: Record<EventGroup, string> = {
  lifecycle: "Records created, archived or restored.",
  responsibility: "Changes to who is responsible.",
  progress: "Work moves to a different status or stage.",
  content: "Changes to record fields, such as dates or titles.",
  related: "Records or discussions linked or unlinked.",
  comments: "New messages in a record’s discussion.",
};

/** What a new subscription can listen to. */
export const subscriptionScopeOptions = [
  { value: "record", label: "One record" },
  { value: "container", label: "Everything in…" },
  { value: "type", label: "Record types" },
  { value: "conversation", label: "A conversation" },
] as const;

export const subscriptionGroupTitles = { active: "Active", paused: "Paused" } as const;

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

/** "a, b and c", or "a, b or c". Hermes has no `Intl.ListFormat`, so it joins by hand there. */
function formatList(items: readonly string[], type: "conjunction" | "disjunction" = "conjunction") {
  if ("ListFormat" in Intl) return new Intl.ListFormat("en-US", { type }).format(items);
  const word = type === "conjunction" ? "and" : "or";
  if (items.length < 3) return items.join(` ${word} `);
  return `${items.slice(0, -1).join(", ")}, ${word} ${items.at(-1)}`;
}

/** The record types a type scope names, as running text: "All tasks and deals". */
function describeRecordTypes(types: readonly EntityType[]) {
  return `All ${formatList(types.map((type) => recordTypes[type].plural.toLowerCase()))}`;
}

/** The events a subscription listens for, as running text. */
export function describeEventGroups(groups: readonly EventGroup[]) {
  if (eventGroups.every((group) => groups.includes(group))) return "All changes";
  return formatList(
    eventGroups
      .filter((group) => groups.includes(group))
      .map((group, index) => {
        const label = eventGroupLabels[group];
        return index === 0 ? label : label.toLowerCase();
      }),
  );
}

type ScopeConversation = NonNullable<SubscriptionView["scopeConversation"]>;

/** What a subscription listens to, for its row title. */
export type SubscriptionTarget =
  | { kind: "record" | "container"; record: { id: string; entityType: EntityType; title: string } }
  | { kind: "conversation"; conversation: ScopeConversation & { title: string } }
  | { kind: "hidden"; text: string }
  | { kind: "text"; text: string };

export function subscriptionTarget(
  subscription: Pick<
    SubscriptionView,
    "scope" | "scopeRecord" | "scopeConversation" | "entityTypes"
  >,
): SubscriptionTarget {
  const { scope, scopeRecord, scopeConversation } = subscription;
  if (scope === "responsible") return { kind: "text", text: "Records it is responsible for" };
  if (scope === "type")
    return { kind: "text", text: describeRecordTypes(subscription.entityTypes) };
  if (scope === "conversation")
    return !scopeConversation || scopeConversation.title === null
      ? { kind: "hidden", text: hiddenConversation }
      : {
          kind: "conversation",
          conversation: { ...scopeConversation, title: scopeConversation.title },
        };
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
  if (target.kind === "conversation") return conversationTargetText(target.conversation);
  return target.kind === "container" ? `Everything in ${target.record.title}` : target.record.title;
}

/** "Messages in #general" for a channel, "Messages in Launch team" for a group. */
export const conversationTargetText = ({
  kind,
  title,
}: {
  kind: "channel" | "group";
  title: string;
}) => `Messages in ${kind === "channel" ? `#${title}` : title}`;

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const count = (value: number, one: string, many: string) =>
  `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`;

/** What a subscription did: events it heard, and turns it ran in the last 30 days. */
export function describeSubscriptionFigures(figures: SubscriptionFigures) {
  return [
    count(figures.eventsMatched, "event", "events"),
    `${count(figures.turns, "run", "runs")} in 30 days`,
    ...(figures.eventsSkipped
      ? [`${count(figures.eventsSkipped, "event", "events")} skipped`]
      : []),
  ];
}

/** When the run its events queued starts, and why it waits. */
export function describeNextRun(
  nextRun: NonNullable<SubscriptionView["nextRun"]>,
  agentName: string,
) {
  const at = formatDateTime(nextRun.startsAt);
  switch (nextRun.waitingFor) {
    case "events":
      return `Next run ${at}, after more events settle`;
    case "rate_limit":
      return `Next run ${at}: it ran ${subscriptionTiming.burst} times in a row, so it slows down`;
    case "running_turn":
      return "Next run after the current run ends";
    case "agent":
      return `Next run when ${agentName} has a free slot on its desktop`;
  }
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

/** "Project, Company or Table": what "Everything in…" can name. */
export const subscribableContainerLabel = formatList(
  subscribableContainerKinds.map((kind) => recordTypes[kind].label),
  "disjunction",
);

function recordTypeParent(type: EntityType): EntityType | undefined {
  const rule: RecordType = recordTypes[type];
  return rule.parent;
}
