import type { SubscriptionScope, SubscriptionView } from "@substrate/contracts/agent-work";
import { contextEntityTypes, type ContextEntityType } from "@substrate/contracts/context/input";
import type { EntityType } from "@substrate/contracts/records";

import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { EditDeleteActions, SourceWarning } from "../work-ui";
import { Tag } from "@/components/feedback/badges/tag";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { entityKinds } from "@/components/records/entity-kinds";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Switch } from "@/components/ui/switch";
import {
  describeEventGroups,
  describeNextRun,
  subscriptionCreatorLabel,
  subscriptionSource,
  subscriptionStatusLabel,
  subscriptionTarget,
  subscriptionTargetText,
  type SubscriptionTarget,
} from "@/lib/agent-work/subscriptions/subscriptions";
import { messageLink, recordLink } from "@/lib/navigation/record-links";
import { ChevronRight, Layers, LockKeyhole, Pause, UserRoundCheck } from "lucide-react";

const scopeLabels: Record<SubscriptionScope, string> = {
  record: "One record",
  container: "Container and its records",
  type: "Record types",
  responsible: "Assigned records",
  conversation: "Conversation",
};

const linkable = (type: EntityType): type is ContextEntityType =>
  contextEntityTypes.some((candidate) => candidate === type);

const hasKind = (type: EntityType): type is Extract<EntityType, keyof typeof entityKinds> =>
  type in entityKinds;

const iconProps = { "aria-hidden": true, className: "text-muted-foreground" } as const;

function SubscriptionIcon({
  scope,
  target,
}: {
  scope: SubscriptionScope;
  target: SubscriptionTarget;
}) {
  if (target.kind === "hidden") return <LockKeyhole {...iconProps} />;
  if (target.kind === "conversation")
    return <ConversationKindIcon kind={target.conversation.kind} {...iconProps} />;
  if (target.kind === "text")
    return scope === "responsible" ? <UserRoundCheck {...iconProps} /> : <Layers {...iconProps} />;
  const Icon = hasKind(target.record.entityType)
    ? entityKinds[target.record.entityType].icon
    : Layers;
  return <Icon {...iconProps} />;
}

function SubscriptionTargetName({
  organizationId,
  target,
}: {
  organizationId: string;
  target: SubscriptionTarget;
}) {
  if (target.kind === "hidden")
    return <span className="truncate text-muted-foreground">{target.text}</span>;
  if (target.kind === "text") return <span className="truncate">{target.text}</span>;
  if (target.kind === "conversation")
    return (
      <Link
        {...messageLink(organizationId, target.conversation.id, target.threadId ?? undefined)}
        className="truncate text-primary hover:underline"
      >
        {subscriptionTargetText(target)}
      </Link>
    );
  const { record } = target;
  const label = linkable(record.entityType) ? (
    <Link
      {...recordLink(organizationId, { entityType: record.entityType, entityId: record.id })}
      className="truncate text-primary hover:underline"
    >
      {record.title}
    </Link>
  ) : (
    <span className="truncate">{record.title}</span>
  );
  if (target.kind === "record") return label;
  return (
    <span className="flex min-w-0 gap-1">
      <span className="shrink-0">Everything in</span>
      {label}
    </span>
  );
}

export function SubscriptionRow({
  subscription,
  agentName,
  organizationId,
  onEdit,
  onDelete,
  onPausedChange,
  togglingId,
  selected,
  memory,
}: {
  subscription: SubscriptionView;
  agentName: string;
  organizationId: string;
  onEdit: (subscriptionId: string) => void;
  onDelete: (subscription: SubscriptionView) => void;
  onPausedChange: (subscription: SubscriptionView, paused: boolean) => void;
  togglingId?: string;
  selected?: boolean;
  memory?: ReactNode;
}) {
  const target = subscriptionTarget(subscription);
  const name = subscriptionTargetText(target);
  if (target.kind === "hidden")
    return (
      <Item asChild size="xs">
        <li>{name}</li>
      </Item>
    );
  const paused = subscription.status === "paused";
  const rowEvents = subscription.actions
    ?.map((action) => (action === "row_created" ? "Row added" : "Row updated"))
    .join(" · ");
  const creators = { system: "Built in", owner: "You", agent: agentName };
  const stats: [string, ReactNode, string?][] = [
    ["Added by", creators[subscription.createdBy], "wrap-anywhere"],
  ];
  if (subscription.destination === null)
    stats.push([
      "Matched events",
      subscription.figures.eventsMatched.toLocaleString(),
      "tabular-nums",
    ]);
  else
    stats.push(
      [
        "Last run",
        subscription.lastFiredAt ? <Timestamp value={subscription.lastFiredAt} /> : "Not yet",
      ],
      ["Runs (30d)", subscription.figures.turns.toLocaleString(), "tabular-nums"],
    );
  return (
    <Item asChild size="xs">
      <li className="group/row">
        <Collapsible defaultOpen={selected} asChild>
          <div className="grid w-full min-w-0 gap-1">
            <div className="flex min-w-0 items-center gap-2">
              <ItemMedia variant="icon">
                <SubscriptionIcon scope={subscription.scope} target={target} />
              </ItemMedia>
              <ItemContent>
                <div className="flex min-w-0">
                  <ItemTitle>
                    <SubscriptionTargetName organizationId={organizationId} target={target} />
                    {subscription.pauseReason === "quiet" && (
                      <Tag icon={<Pause className="size-3" />}>
                        {subscriptionStatusLabel(subscription)}
                      </Tag>
                    )}
                  </ItemTitle>
                </div>
              </ItemContent>
              <div className="shrink-0">
                <ItemActions>
                  <EditDeleteActions
                    name={name}
                    alwaysVisible
                    onEdit={() => onEdit(subscription.id)}
                    onDelete={
                      subscription.createdBy !== "system" ? () => onDelete(subscription) : undefined
                    }
                  />
                  <Switch
                    aria-label={subscription.expiresAt ? `Follow ${name}` : `Listen to ${name}`}
                    checked={!paused}
                    disabled={togglingId === subscription.id}
                    onCheckedChange={(listening) => onPausedChange(subscription, !listening)}
                  />
                </ItemActions>
              </div>
            </div>
            <div className="grid min-w-0 gap-1 pl-6">
              <SourceWarning source={subscriptionSource(subscription)} />
              <p className="text-sm text-muted-foreground">
                {subscription.scope === "conversation"
                  ? "New messages"
                  : rowEvents || describeEventGroups(subscription.groups)}
                {subscription.expiresAt && " · Automatic thread follow"}
              </p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <dl className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  {stats.map(([label, value, extra]) => (
                    <div key={label} className="flex min-w-0 gap-1">
                      <dt>{label}</dt>
                      <dd className={`text-foreground ${extra ?? ""}`}>{value}</dd>
                    </div>
                  ))}
                </dl>
                <CollapsibleTrigger asChild>
                  <Button type="button" variant="disclosure" size="xs">
                    <ChevronRight className="group-data-[state=open]/button:rotate-90" />
                    Instructions & memory
                    <span className="sr-only"> for {name}</span>
                  </Button>
                </CollapsibleTrigger>
              </div>
              {subscription.nextRun && (
                <p className="text-xs text-muted-foreground">
                  {describeNextRun(subscription.nextRun, agentName)}
                </p>
              )}
              {subscription.pauseReason === "quiet" && (
                <p className="text-xs text-muted-foreground">
                  Paused because its recent runs had nothing to tell you. Turn it on to listen
                  again.
                </p>
              )}
              <CollapsibleContent>
                <div className="mt-3 grid min-w-0 gap-4 border-t pt-4">
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">What {agentName} should do</p>
                    <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">
                      {subscription.instructions || "No additional instructions."}
                    </p>
                  </div>
                  {subscription.expiresAt && (
                    <p className="text-xs text-muted-foreground">
                      Expires <Timestamp value={subscription.expiresAt} /> unless someone replies.
                      Turn following off to stop it. Mentions can still request individual work.
                    </p>
                  )}
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>{scopeLabels[subscription.scope]}</span>
                    <span>{subscriptionCreatorLabel(subscription.createdBy, agentName)}</span>
                    <span>
                      Added <Timestamp value={subscription.createdAt} format="date" />
                    </span>
                    <span>
                      {subscription.figures.eventsMatched.toLocaleString()} matched events
                    </span>
                    {subscription.figures.eventsSkipped > 0 && (
                      <span>
                        {subscription.figures.eventsSkipped.toLocaleString()} skipped events
                      </span>
                    )}
                  </div>
                  {memory}
                </div>
              </CollapsibleContent>
            </div>
          </div>
        </Collapsible>
      </li>
    </Item>
  );
}
