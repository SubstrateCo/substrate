import type { SubscriptionView } from "@substrate/contracts/agent-work";

import { useQuery } from "@tanstack/react-query";

import { useRef } from "react";

import { SubscriptionEditor } from "./subscription-editor";
import { SubscriptionListView } from "./subscription-list-view";
import type { SubscriptionRowActions } from "./subscription-row";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  blankSubscriptionDraft,
  subscriptionChanges,
  subscriptionCreateFields,
  subscriptionDraft,
  type SubscriptionDraft,
} from "@/lib/agent-work/subscriptions/draft";
import {
  subscriptionTarget,
  subscriptionTargetText,
} from "@/lib/agent-work/subscriptions/subscriptions";
import { useSubscriptionActions } from "@/queries/agent-work/mutations";
import { subscriptionsOptions } from "@/queries/agent-work/server";
import { toast } from "sonner";

const saveFailed = "We couldn’t save this subscription. Try again.";

const nameOf = (subscription: SubscriptionView) =>
  subscriptionTargetText(subscriptionTarget(subscription));

/** The owner's view of the record changes an agent listens to. Agent settings show it only to the owner. */
export function Subscriptions({ agentId, name }: { agentId: string; name: string }) {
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
  const rowActions: SubscriptionRowActions = {
    onEdit: (subscriptionId) => editor.open(subscriptionId),
    onDelete: (subscription) => deletion.open(subscription),
    togglingId: toggles.update.isPending ? toggles.update.variables.subscriptionId : undefined,
    onPausedChange: (subscription, paused) =>
      toggles.update.mutate(
        { subscriptionId: subscription.id, changes: { paused } },
        {
          onSuccess: () =>
            toast.success(`${nameOf(subscription)} ${paused ? "paused" : "turned on"}.`),
          onError: (error) =>
            toast.error(
              actionErrorMessage(error, "We couldn’t change this subscription. Try again."),
            ),
        },
      ),
  };
  return (
    <div ref={region} tabIndex={-1} className="outline-none">
      <SubscriptionListView
        agentName={name}
        organizationId={organizationId}
        subscriptions={subscriptions.data ?? []}
        loading={subscriptions.isPending}
        error={subscriptions.error}
        onRetry={() => void subscriptions.refetch()}
        onAdd={() => editor.open("new")}
        onSetUp={() => setup.open(true)}
        settingUp={actions.review.isPending}
        {...rowActions}
      />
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
