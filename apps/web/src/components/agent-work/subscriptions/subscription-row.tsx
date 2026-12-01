import type { SubscriptionView } from "@substrate/contracts/agent-work";

import { SubscriptionNotes } from "./subscription-notes";
import { SubscriptionIcon, SubscriptionTargetName } from "./subscription-target";
import { SkeletonText } from "@/components/feedback/skeleton-text";
import { Tag } from "@/components/feedback/tag";
import { RowAction, RowActions } from "@/components/layout/row-actions";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Switch } from "@/components/ui/switch";
import {
  describeEventGroups,
  describeSubscriptionFigures,
  subscriptionCreatorLabel,
  subscriptionLevelLabels,
  subscriptionStatusLabel,
  subscriptionTarget,
  subscriptionTargetText,
} from "@/lib/agent-work/subscriptions";
import { formatDateTime } from "@/lib/format/date";
import { Pencil, Trash2 } from "lucide-react";

export type SubscriptionRowActions = {
  onEdit: (subscriptionId: string) => void;
  onDelete: (subscription: SubscriptionView) => void;
  onPausedChange: (subscription: SubscriptionView, paused: boolean) => void;
  togglingId?: string;
};

export function SubscriptionRow({
  subscription,
  agentName,
  organizationId,
  onEdit,
  onDelete,
  onPausedChange,
  togglingId,
}: {
  subscription: SubscriptionView;
  agentName: string;
  organizationId: string;
} & SubscriptionRowActions) {
  const target = subscriptionTarget(subscription);
  const name = subscriptionTargetText(target);
  const paused = subscription.status === "paused";
  return (
    <Item asChild size="xs" className="group/row">
      <li>
        <ItemMedia variant="icon">
          <SubscriptionIcon scope={subscription.scope} target={target} />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle className="max-w-full">
            <SubscriptionTargetName organizationId={organizationId} target={target} />
            <Tag>{subscriptionLevelLabels[subscription.level]}</Tag>
            {paused && <Tag>{subscriptionStatusLabel(subscription)}</Tag>}
          </ItemTitle>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <ItemDescription>{describeEventGroups(subscription.groups)}</ItemDescription>
            {subscription.includeAgents && (
              <ItemDescription>Also hears other agents</ItemDescription>
            )}
            <ItemDescription>
              {subscriptionCreatorLabel(subscription.createdBy, agentName)}
            </ItemDescription>
            {describeSubscriptionFigures(subscription.figures).map((figure) => (
              <ItemDescription key={figure}>{figure}</ItemDescription>
            ))}
            {subscription.lastFiredAt && (
              <ItemDescription>Last run {formatDateTime(subscription.lastFiredAt)}</ItemDescription>
            )}
          </div>
          {subscription.pauseReason === "quiet" && (
            <ItemDescription>
              Paused because its recent runs had nothing to tell you. Turn it on to listen again.
            </ItemDescription>
          )}
          {subscription.instructions && (
            <p className="text-sm wrap-anywhere whitespace-pre-wrap">{subscription.instructions}</p>
          )}
          {subscription.notes && (
            <SubscriptionNotes agentName={agentName} notes={subscription.notes} />
          )}
        </ItemContent>
        <ItemActions className="self-start">
          <RowActions label={`Actions for ${name}`}>
            <RowAction label={`Edit ${name}`} onClick={() => onEdit(subscription.id)}>
              <Pencil />
            </RowAction>
            {subscription.createdBy !== "system" && (
              <RowAction
                label={`Delete ${name}`}
                destructive
                onClick={() => onDelete(subscription)}
              >
                <Trash2 />
              </RowAction>
            )}
          </RowActions>
          <Switch
            aria-label={`Listen to ${name}`}
            checked={!paused}
            disabled={togglingId === subscription.id}
            onCheckedChange={(listening) => onPausedChange(subscription, !listening)}
          />
        </ItemActions>
      </li>
    </Item>
  );
}

export function SubscriptionRowLoading() {
  return (
    <Item asChild size="xs">
      <li>
        <ItemContent className="min-w-0">
          <p className="text-sm font-medium">
            <SkeletonText width="12rem" />
          </p>
          <p className="text-xs text-muted-foreground">
            <SkeletonText width="16rem" />
          </p>
        </ItemContent>
      </li>
    </Item>
  );
}
