import type { SubscriptionScope, SubscriptionView } from "@substrate/contracts/agent-work";
import { contextTargetTypes, type ContextTargetType } from "@substrate/contracts/context/input";
import type { EntityType } from "@substrate/contracts/records";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useRef } from "react";

import { WorkRowLoading } from "../work-ui";
import { SubscriptionEditor } from "./subscription-editor";
import { entityKinds } from "@/components/context/entity-kinds";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { SettingsList } from "@/components/layout/settings-section";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Switch } from "@/components/ui/switch";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  blankSubscriptionDraft,
  subscriptionChanges,
  subscriptionCreateFields,
  subscriptionDraft,
  type SubscriptionDraft,
} from "@/lib/agent-work/subscriptions/draft";
import {
  describeEventGroups,
  describeNextRun,
  describeSubscriptionFigures,
  groupSubscriptions,
  subscriptionCreatorLabel,
  subscriptionStatusLabel,
  subscriptionTarget,
  subscriptionTargetText,
  type SubscriptionGroup,
  type SubscriptionTarget,
} from "@/lib/agent-work/subscriptions/subscriptions";
import { formatDateTime } from "@/lib/format/date";
import { messageLink, recordLink } from "@/lib/navigation/record-links";
import { listPhase } from "@/lib/resource-state";
import { useSubscriptionActions } from "@/queries/agent-work/mutations";
import { subscriptionsOptions } from "@/queries/agent-work/server";
import { BellRing, Layers, LockKeyhole, Pencil, Plus, Trash2, UserRoundCheck } from "lucide-react";
import { toast } from "sonner";

const saveFailed = "We couldn’t save this subscription. Try again.";

const groupTitles: Record<SubscriptionGroup, string> = {
  active: "Active",
  paused: "Paused",
};

const nameOf = (subscription: SubscriptionView) =>
  subscriptionTargetText(subscriptionTarget(subscription));

const linkable = (type: EntityType): type is ContextTargetType =>
  contextTargetTypes.some((candidate) => candidate === type);

const hasKind = (type: EntityType): type is Extract<EntityType, keyof typeof entityKinds> =>
  type in entityKinds;

const iconProps = { "aria-hidden": true, className: "text-muted-foreground" } as const;

/** The record kind's icon, or the scope's icon when the subscription names no record. */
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
  const type = target.record.entityType;
  if (!hasKind(type)) return <Layers {...iconProps} />;
  const Icon = entityKinds[type].icon;
  return <Icon {...iconProps} />;
}

/** What a subscription listens to. A readable record links to its page. */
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
        {...messageLink(organizationId, target.conversation.id)}
        className="truncate text-primary hover:underline"
      >
        {subscriptionTargetText(target)}
      </Link>
    );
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

function SubscriptionRow({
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
  onEdit: (subscriptionId: string) => void;
  onDelete: (subscription: SubscriptionView) => void;
  onPausedChange: (subscription: SubscriptionView, paused: boolean) => void;
  togglingId?: string;
}) {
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
            {paused && <Tag>{subscriptionStatusLabel(subscription)}</Tag>}
          </ItemTitle>
          {subscription.instructions && (
            <p className="text-sm wrap-anywhere whitespace-pre-wrap">{subscription.instructions}</p>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {subscription.scope !== "conversation" && (
              <ItemDescription>{describeEventGroups(subscription.groups)}</ItemDescription>
            )}
            {subscription.includeAgents && (
              <ItemDescription>Also hears other agents</ItemDescription>
            )}
            <ItemDescription>
              {subscriptionCreatorLabel(subscription.createdBy, agentName)}
            </ItemDescription>
            {describeSubscriptionFigures(
              subscription.figures,
              subscription.destination !== null,
            ).map((figure) => (
              <ItemDescription key={figure}>{figure}</ItemDescription>
            ))}
            {subscription.lastFiredAt && (
              <ItemDescription>Last run {formatDateTime(subscription.lastFiredAt)}</ItemDescription>
            )}
            {subscription.nextRun && (
              <ItemDescription>{describeNextRun(subscription.nextRun, agentName)}</ItemDescription>
            )}
          </div>
          {subscription.pauseReason === "quiet" && (
            <ItemDescription>
              Paused because its recent runs had nothing to tell you. Turn it on to listen again.
            </ItemDescription>
          )}
        </ItemContent>
        <ItemActions className="self-start">
          <RowActions label={`Actions for ${name}`} className="opacity-100">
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

/**
 * The owner's view of the record changes an agent listens to. Agent settings show it only to the
 * owner. `setup` offers to ask the agent to set up its own, in a turn: an external agent has none.
 */
export function Subscriptions({
  agentId,
  name,
  setup: offerSetup = true,
}: {
  agentId: string;
  name: string;
  setup?: boolean;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const subscriptions = useQuery(subscriptionsOptions(userId, organizationId, agentId));
  const actions = useSubscriptionActions(userId, organizationId);
  const toggles = useSubscriptionActions(userId, organizationId);
  const region = useRef<HTMLDivElement>(null);
  const editor = useStateDialog<string>(region);
  const deletion = useStateDialog<SubscriptionView>(region);
  const setup = useStateDialog<true>(region);
  const editingId = editor.value;
  const deleting = deletion.value;
  const editing = subscriptions.data?.find((subscription) => subscription.id === editingId);
  const saveError = actions.create.error ?? actions.update.error;
  const items = subscriptions.data ?? [];
  const onRetry = () => void subscriptions.refetch();
  const close = () => {
    editor.close();
    actions.create.reset();
    actions.update.reset();
  };
  const onSaved = (verb: string) => () => {
    toast.success(`Subscription ${verb}.`);
    close();
  };
  const save = (draft: SubscriptionDraft) => {
    if (!editing)
      return actions.create.mutate(
        { userAgentId: agentId, ...subscriptionCreateFields(draft) },
        { onSuccess: onSaved("created") },
      );
    const changes = subscriptionChanges(editing, draft);
    if (Object.keys(changes).length === 0) return close();
    actions.update.mutate({ subscriptionId: editing.id, changes }, { onSuccess: onSaved("saved") });
  };
  return (
    <div ref={region} tabIndex={-1} className="outline-none">
      <div className="grid min-w-0 gap-6">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" onClick={() => editor.open("new")}>
            <Plus aria-hidden="true" />
            New subscription
          </Button>
          {offerSetup && (
            <PendingButton
              type="button"
              size="sm"
              variant="outline"
              pending={actions.review.isPending}
              onClick={() => setup.open(true)}
            >
              Set up subscriptions
            </PendingButton>
          )}
        </div>
        <ListBody
          phase={listPhase({ items, loading: subscriptions.isPending, error: subscriptions.error })}
          loading={
            <div role="status" aria-label="Loading subscriptions">
              <SettingsList hidden>
                <WorkRowLoading />
                <WorkRowLoading />
              </SettingsList>
            </div>
          }
          error={
            <ErrorState variant="compact" title="Couldn’t load subscriptions" onRetry={onRetry} />
          }
          empty={
            <ContentNotice
              variant="compact"
              icon={BellRing}
              title="No subscriptions yet"
              description={`A subscription tells ${name} when records change, so it can keep you posted or act in the background. Add one, or ask ${name} to set up its own.`}
            />
          }
        >
          {() => (
            <div className="grid min-w-0 gap-6" role="list" aria-label="Subscriptions">
              {groupSubscriptions(items).map(({ group, subscriptions: rows }) => (
                <div role="listitem" key={group}>
                  <SettingsList
                    title={`${groupTitles[group]} (${rows.length})`}
                    label={groupTitles[group]}
                  >
                    {rows.map((subscription) => (
                      <SubscriptionRow
                        key={subscription.id}
                        subscription={subscription}
                        agentName={name}
                        organizationId={organizationId}
                        onEdit={(subscriptionId) => editor.open(subscriptionId)}
                        onDelete={(row) => deletion.open(row)}
                        togglingId={
                          toggles.update.isPending
                            ? toggles.update.variables.subscriptionId
                            : undefined
                        }
                        onPausedChange={(row, paused) =>
                          toggles.update.mutate(
                            { subscriptionId: row.id, changes: { paused } },
                            {
                              onSuccess: () =>
                                toast.success(`${nameOf(row)} ${paused ? "paused" : "turned on"}.`),
                              onError: (error) =>
                                toast.error(
                                  actionErrorMessage(
                                    error,
                                    "We couldn’t change this subscription. Try again.",
                                  ),
                                ),
                            },
                          )
                        }
                      />
                    ))}
                  </SettingsList>
                </div>
              ))}
            </div>
          )}
        </ListBody>
      </div>
      {editingId && (editing || editingId === "new") && (
        <SubscriptionEditor
          key={editingId}
          agentName={name}
          editing={editing && { name: nameOf(editing), instructions: editing.instructions }}
          initial={editing ? subscriptionDraft(editing) : blankSubscriptionDraft()}
          pending={actions.create.isPending || actions.update.isPending}
          error={saveError && actionErrorMessage(saveError, saveFailed)}
          onSave={save}
          onCancel={close}
          onRestoreFocus={editor.restoreFocus}
        />
      )}
      {setup.value && (
        <ConfirmDialog
          title={`Ask ${name} to set up subscriptions?`}
          description={`${name} reads its instructions and the records you can open, then subscribes to a few it should follow. It tells you in your conversation what it chose. You can change, pause or delete any of them here.`}
          confirmLabel={`Ask ${name}`}
          pending={actions.review.isPending}
          error={actions.review.error}
          errorDescription="We couldn’t ask the agent. Try again."
          onConfirm={() =>
            actions.review.mutate(agentId, {
              onSuccess: () => {
                toast.success(`${name} will set up its subscriptions.`);
                setup.close();
              },
            })
          }
          onClose={() => {
            setup.close();
            actions.review.reset();
          }}
          onRestoreFocus={setup.restoreFocus}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete the subscription to ${nameOf(deleting)}?`}
          description={`${name} stops hearing about these changes. Work it already did stays in its work and your conversations. You can’t undo this.`}
          confirmLabel="Delete subscription"
          destructive
          pending={actions.remove.isPending}
          error={actions.remove.error}
          errorDescription="We couldn’t delete this subscription. Try again."
          onConfirm={() =>
            actions.remove.mutate(deleting.id, {
              onSuccess: () => {
                toast.success("Subscription deleted.");
                deletion.close();
              },
            })
          }
          onClose={() => {
            deletion.close();
            actions.remove.reset();
          }}
          onRestoreFocus={deletion.restoreFocus}
        />
      )}
    </div>
  );
}
