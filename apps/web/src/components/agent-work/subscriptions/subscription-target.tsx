import type { SubscriptionScope } from "@substrate/contracts/agent-work";
import { contextTargetTypes, type ContextTargetType } from "@substrate/contracts/context/input";
import type { EntityType } from "@substrate/contracts/records";

import { Link } from "@tanstack/react-router";

import { entityKinds } from "@/components/context/entity-kinds";
import type { SubscriptionTarget } from "@/lib/agent-work/subscriptions/subscriptions";
import { recordLink } from "@/lib/navigation/record-links";
import { Layers, LockKeyhole, UserRoundCheck } from "lucide-react";

const linkable = (type: EntityType): type is ContextTargetType =>
  contextTargetTypes.some((candidate) => candidate === type);

const hasKind = (type: EntityType): type is Extract<EntityType, keyof typeof entityKinds> =>
  type in entityKinds;

const iconProps = { "aria-hidden": true, className: "text-muted-foreground" } as const;

/** The record kind's icon, or the scope's icon when the subscription names no record. */
export function SubscriptionIcon({
  scope,
  target,
}: {
  scope: SubscriptionScope;
  target: SubscriptionTarget;
}) {
  if (target.kind === "hidden") return <LockKeyhole {...iconProps} />;
  if (target.kind === "text")
    return scope === "responsible" ? <UserRoundCheck {...iconProps} /> : <Layers {...iconProps} />;
  const type = target.record.entityType;
  if (!hasKind(type)) return <Layers {...iconProps} />;
  const Icon = entityKinds[type].icon;
  return <Icon {...iconProps} />;
}

/** What a subscription listens to. A readable record links to its page. */
export function SubscriptionTargetName({
  organizationId,
  target,
}: {
  organizationId: string;
  target: SubscriptionTarget;
}) {
  if (target.kind === "hidden")
    return <span className="truncate text-muted-foreground">{target.text}</span>;
  if (target.kind === "text") return <span className="truncate">{target.text}</span>;
  const { record } = target;
  const name = linkable(record.entityType) ? (
    <Link
      {...recordLink(organizationId, { entityType: record.entityType, entityId: record.id })}
      className="truncate text-primary hover:underline"
    >
      {record.title}
    </Link>
  ) : (
    <span className="truncate">{record.title}</span>
  );
  if (target.kind === "record") return name;
  return (
    <span className="flex min-w-0 gap-1">
      <span className="shrink-0">Everything in</span>
      {name}
    </span>
  );
}
