import type { SubscriptionScope, SubscriptionView } from "@substrate/contracts/agent-work";
import {
  blankSubscriptionDraft,
  subscriptionChanges,
  subscriptionCreateFields,
  subscriptionDraft,
  type SubscriptionDraft,
} from "@substrate/contracts/agent-work/presentation/subscriptions/draft";
import {
  describeEventGroups,
  describeNextRun,
  describeSubscriptionFigures,
  groupSubscriptions,
  subscriptionCreatorLabel,
  subscriptionGroupTitles,
  subscriptionStatusLabel,
  subscriptionTarget,
  subscriptionTargetText,
  type SubscriptionTarget,
} from "@substrate/contracts/agent-work/presentation/subscriptions/subscriptions";
import { contextTargetTypes, type ContextTargetType } from "@substrate/contracts/context/input";
import { formatDateTime } from "@substrate/contracts/format/date";
import type { EntityType } from "@substrate/contracts/records";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { useAgentWorkEnv } from "../env";
import { PendingButton } from "../pending-button";
import { usePullRefresh } from "../pull-refresh";
import { Tag } from "../work-ui";
import { SubscriptionEditor } from "./subscription-editor";
import { MotionRow } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import type { WorkLink } from "@/features/agent-work/links";
import { useSubscriptionActions } from "@/features/agent-work/mutations";
import { subscriptionsOptions } from "@/features/agent-work/queries";
import { errorText } from "@/features/records/format";
import { ActionSheet, ConfirmSheet, type SheetAction } from "@/features/records/ui/sheet";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { recordTargetFor } from "@/lib/navigation";
import { captureToast } from "@/lib/toast";
import {
  BellRing,
  Hash,
  Layers,
  LockKeyhole,
  Plus,
  UserRoundCheck,
  Users,
  type LucideIcon,
} from "lucide-react-native";

const nameOf = (subscription: SubscriptionView) =>
  subscriptionTargetText(subscriptionTarget(subscription));

const linkable = (type: EntityType): type is ContextTargetType =>
  contextTargetTypes.some((candidate) => candidate === type);

function targetIcon(scope: SubscriptionScope, target: SubscriptionTarget): LucideIcon {
  if (target.kind === "hidden") return LockKeyhole;
  if (target.kind === "conversation") return target.conversation.kind === "channel" ? Hash : Users;
  if (target.kind === "text") return scope === "responsible" ? UserRoundCheck : Layers;
  return Layers;
}

function targetLink(target: SubscriptionTarget): WorkLink | undefined {
  if (target.kind === "conversation")
    return { kind: "conversation", conversationId: target.conversation.id };
  if (target.kind !== "record" && target.kind !== "container") return undefined;
  const { record } = target;
  return linkable(record.entityType)
    ? { kind: "record", target: recordTargetFor(record.entityType, record.id) }
    : undefined;
}

function SubscriptionRow({
  subscription,
  agentName,
  toggling,
  onPress,
  onPausedChange,
}: {
  subscription: SubscriptionView;
  agentName: string;
  toggling: boolean;
  onPress: () => void;
  onPausedChange: (paused: boolean) => void;
}) {
  const target = subscriptionTarget(subscription);
  const name = subscriptionTargetText(target);
  const paused = subscription.status === "paused";
  const details = [
    ...(subscription.scope !== "conversation" ? [describeEventGroups(subscription.groups)] : []),
    ...(subscription.includeAgents ? ["Also hears other agents"] : []),
    subscriptionCreatorLabel(subscription.createdBy, agentName),
    ...describeSubscriptionFigures(subscription.figures),
    ...(subscription.lastFiredAt ? [`Last run ${formatDateTime(subscription.lastFiredAt)}`] : []),
    ...(subscription.nextRun ? [describeNextRun(subscription.nextRun, agentName)] : []),
  ];
  return (
    <Pressable
      role="button"
      pressScale={false}
      accessibilityLabel={name}
      accessibilityHint="Shows actions"
      onPress={onPress}
      className="flex-row items-start gap-3 px-4 py-3 active:bg-row-hover"
    >
      <Icon
        as={targetIcon(subscription.scope, target)}
        className="mt-0.5 size-4 text-muted-foreground"
      />
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row flex-wrap items-center gap-2">
          <Text
            className={
              target.kind === "hidden"
                ? "shrink text-sm font-medium text-muted-foreground"
                : "shrink text-sm font-medium"
            }
            numberOfLines={1}
          >
            {name}
          </Text>
          {paused ? <Tag label={subscriptionStatusLabel(subscription)} /> : null}
        </View>
        {subscription.instructions ? (
          <Text className="text-sm">{subscription.instructions}</Text>
        ) : null}
        <View className="flex-row flex-wrap gap-x-4 gap-y-0.5">
          {details.map((detail) => (
            <Text key={detail} className="text-xs text-muted-foreground">
              {detail}
            </Text>
          ))}
        </View>
        {subscription.pauseReason === "quiet" ? (
          <Text className="text-xs text-muted-foreground">
            Paused because its recent runs had nothing to tell you. Turn it on to listen again.
          </Text>
        ) : null}
      </View>
      <Switch
        accessibilityLabel={`Listen to ${name}`}
        checked={!paused}
        disabled={toggling}
        onCheckedChange={(listening) => onPausedChange(!listening)}
      />
    </Pressable>
  );
}

/** The owner's view of the record changes an agent listens to, and their controls. */
export function Subscriptions({ agentId, name }: { agentId: string; name: string }) {
  const { scope, openLink } = useAgentWorkEnv();
  const subscriptions = useQuery(subscriptionsOptions(scope, agentId));
  const actions = useSubscriptionActions(scope);
  const toggles = useSubscriptionActions(scope);
  const [editingId, setEditingId] = useState<string>();
  const [menu, setMenu] = useState<SubscriptionView>();
  const [deleting, setDeleting] = useState<SubscriptionView>();
  const [setup, setSetup] = useState(false);
  const refresh = usePullRefresh(() => subscriptions.refetch());
  const items = subscriptions.data ?? [];
  const editing = items.find((subscription) => subscription.id === editingId);
  const close = () => {
    setEditingId(undefined);
    actions.create.reset();
    actions.update.reset();
  };
  const save = (draft: SubscriptionDraft) => {
    const feedback = captureToast();
    const done = (verb: string) => () => {
      feedback.success(`Subscription ${verb}.`);
      close();
    };
    if (!editing)
      return actions.create.mutate(
        { userAgentId: agentId, ...subscriptionCreateFields(draft) },
        { onSuccess: done("created") },
      );
    const changes = subscriptionChanges(editing, draft);
    if (Object.keys(changes).length === 0) return close();
    actions.update.mutate({ subscriptionId: editing.id, changes }, { onSuccess: done("saved") });
  };
  const setPaused = (row: SubscriptionView, paused: boolean) => {
    const feedback = captureToast();
    toggles.update.mutate(
      { subscriptionId: row.id, changes: { paused } },
      {
        onSuccess: () => feedback.success(`${nameOf(row)} ${paused ? "paused" : "turned on"}.`),
        onError: (error) =>
          feedback.error(errorText(error, "We couldn't change this subscription. Try again.")),
      },
    );
  };
  const togglingId = toggles.update.isPending ? toggles.update.variables.subscriptionId : undefined;
  let body: ReactNode;
  if (subscriptions.isPending) body = <LoadingRows rows={2} label="Loading subscriptions" />;
  else if (subscriptions.error)
    body = (
      <ErrorState
        error={subscriptions.error}
        noun="subscriptions"
        onRetry={() => void subscriptions.refetch()}
      />
    );
  else if (!items.length)
    body = (
      <EmptyState
        icon={BellRing}
        title="No subscriptions yet"
        description={`A subscription tells ${name} when records change, so it can keep you posted or act in the background. Add one, or ask ${name} to set up its own.`}
      />
    );
  else
    body = groupSubscriptions(items).map(({ group, subscriptions: rows }) => (
      <View key={group} accessibilityLabel={subscriptionGroupTitles[group]} className="gap-1">
        <Text
          className="px-4 pt-2 text-xs font-medium text-muted-foreground"
          accessibilityRole="header"
        >
          {`${subscriptionGroupTitles[group]} (${rows.length})`}
        </Text>
        <View className="mx-4 overflow-hidden rounded-xl border border-border bg-card">
          {rows.map((subscription, index) => (
            <MotionRow key={subscription.id}>
              {index ? <View className="ml-4 h-px bg-border" /> : null}
              <SubscriptionRow
                subscription={subscription}
                agentName={name}
                toggling={togglingId === subscription.id}
                onPress={() => setMenu(subscription)}
                onPausedChange={(paused) => setPaused(subscription, paused)}
              />
            </MotionRow>
          ))}
        </View>
      </View>
    ));
  const menuActions = (row: SubscriptionView): SheetAction[] => {
    const link = targetLink(subscriptionTarget(row));
    return [
      { label: `Edit ${nameOf(row)}`, onPress: () => setEditingId(row.id) },
      ...(link ? [{ label: `Open ${nameOf(row)}`, onPress: () => openLink(link) }] : []),
      ...(row.createdBy !== "system"
        ? [{ label: `Delete ${nameOf(row)}`, destructive: true, onPress: () => setDeleting(row) }]
        : []),
    ];
  };
  return (
    <View className="flex-1">
      <ScrollView refreshControl={refresh} contentContainerClassName="gap-4 pb-12 pt-4">
        <View className="flex-row flex-wrap items-center gap-2 px-4">
          <Button size="sm" onPress={() => setEditingId("new")}>
            <Icon as={Plus} className="size-4 text-primary-foreground" />
            <Text>New subscription</Text>
          </Button>
          <PendingButton
            size="sm"
            variant="outline"
            pending={actions.review.isPending}
            label="Set up subscriptions"
            onPress={() => setSetup(true)}
          />
        </View>
        {body}
      </ScrollView>
      {editingId && (editing || editingId === "new") ? (
        <SubscriptionEditor
          key={editingId}
          organizationId={scope.organizationId}
          agentName={name}
          editing={editing && { name: nameOf(editing), instructions: editing.instructions }}
          initial={editing ? subscriptionDraft(editing) : blankSubscriptionDraft()}
          pending={actions.create.isPending || actions.update.isPending}
          error={actions.create.error ?? actions.update.error}
          onSave={save}
          onClose={close}
        />
      ) : null}
      {menu ? (
        <ActionSheet
          title={nameOf(menu)}
          actions={menuActions(menu)}
          onClose={() => setMenu(undefined)}
        />
      ) : null}
      {setup ? (
        <ConfirmSheet
          title={`Ask ${name} to set up subscriptions?`}
          description={`${name} reads its instructions and the records you can open, then subscribes to a few it should follow. It tells you in your conversation what it chose. You can change, pause or delete any of them here.`}
          confirmLabel={`Ask ${name}`}
          pending={actions.review.isPending}
          error={actions.review.error}
          onCancel={() => {
            setSetup(false);
            actions.review.reset();
          }}
          onConfirm={() => {
            const feedback = captureToast();
            actions.review.mutate(agentId, {
              onSuccess: () => {
                feedback.success(`${name} will set up its subscriptions.`);
                setSetup(false);
              },
            });
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmSheet
          title={`Delete the subscription to ${nameOf(deleting)}?`}
          description={`${name} stops hearing about these changes. Work it already did stays in its work and your conversations. You can't undo this.`}
          confirmLabel="Delete subscription"
          destructive
          pending={actions.remove.isPending}
          error={actions.remove.error}
          onCancel={() => {
            setDeleting(undefined);
            actions.remove.reset();
          }}
          onConfirm={() => {
            const feedback = captureToast();
            actions.remove.mutate(deleting.id, {
              onSuccess: () => {
                feedback.success("Subscription deleted.");
                setDeleting(undefined);
              },
            });
          }}
        />
      ) : null}
    </View>
  );
}
