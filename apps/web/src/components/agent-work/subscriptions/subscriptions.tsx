import type { SubscriptionView } from "@substrate/contracts/agent-work";
import type { AgentKind } from "@substrate/contracts/agents";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useRef } from "react";

import { SourceWarnings } from "../source-warning";
import { WorkRowLoading } from "../work-ui";
import { SubscriptionEditor } from "./subscription-editor";
import { SubscriptionRow } from "./subscription-row";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { AgentMemory } from "@/components/agents/settings/memory/agent-memory";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SettingsList, SettingsSection } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  blankSubscriptionDraft,
  subscriptionChanges,
  subscriptionCreateFields,
  subscriptionDraft,
  type SubscriptionDraft,
} from "@/lib/agent-work/subscriptions/draft";
import {
  groupSubscriptions,
  subscriptionTarget,
  subscriptionTargetText,
  type SubscriptionGroup,
} from "@/lib/agent-work/subscriptions/subscriptions";
import { agentLink } from "@/lib/navigation/record-links";
import { listPhase } from "@/lib/resource-state";
import { useSubscriptionActions } from "@/queries/agent-work/mutations";
import { subscriptionsOptions } from "@/queries/agent-work/server";
import { BellRing, Plus } from "lucide-react";
import { toast } from "sonner";

const saveFailed = "We couldn’t save this subscription. Try again.";

const groupTitles: Record<SubscriptionGroup, string> = {
  active: "Active",
  paused: "Paused",
};

const nameOf = (subscription: SubscriptionView) =>
  subscriptionTargetText(subscriptionTarget(subscription));

/** The owner's view of the record changes an agent listens to. Agent settings show it only to the owner. */
export function Subscriptions({
  agentId,
  name,
  selectedId,
  homeDevice = null,
  title = "Listening for changes",
  kind = "harness",
}: {
  agentId: string;
  name: string;
  selectedId?: string;
  homeDevice?: { name: string; current: boolean } | null;
  title?: string;
  kind?: AgentKind;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const subscriptions = useQuery(subscriptionsOptions(userId, organizationId, agentId));
  const actions = useSubscriptionActions(userId, organizationId);
  const askAgent = useAgentAction();
  const toggles = useSubscriptionActions(userId, organizationId);
  const region = useRef<HTMLDivElement>(null);
  const editor = useStateDialog<string>(region);
  const deletion = useStateDialog<SubscriptionView>(region);
  const editingId = editor.value;
  const deleting = deletion.value;
  const items = (subscriptions.data ?? []).filter((row) => !selectedId || row.id === selectedId);
  const editing = items.find(
    (row) => row.id === editingId && subscriptionTarget(row).kind !== "hidden",
  );
  const saveError = actions.create.error ?? actions.update.error;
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
  const openEditor = (id: string) => {
    if (kind === "external") return editor.open(id);
    const subscription = subscriptions.data?.find((row) => row.id === id);
    askAgent(
      {
        ownAgentId: agentId,
        body: subscription
          ? `Update your subscription to ${JSON.stringify(nameOf(subscription))} (subscription ID: ${subscription.id}). Keep other settings unchanged. Changes: `
          : "Watch these records or conversations for me: \nTell me only when: \nReport here: ",
      },
      () => editor.open(id),
    );
  };
  return (
    <div ref={region} tabIndex={-1} className="outline-none">
      <SourceWarnings agentId={agentId}>
        <SettingsSection
          title={title}
          description={
            kind === "external"
              ? "Matching changes go to the assistant's inbox."
              : "Matching changes can start work when your settings allow it."
          }
          actions={
            selectedId ? (
              <Button asChild size="sm" variant="ghost">
                <Link {...agentLink(organizationId, agentId, { view: "subscriptions" })}>
                  All subscriptions
                </Link>
              </Button>
            ) : (
              <Button type="button" size="sm" onClick={() => openEditor("new")}>
                <Plus aria-hidden="true" />
                New subscription
              </Button>
            )
          }
        >
          <ListBody
            phase={listPhase({
              items,
              loading: subscriptions.isPending,
              error: subscriptions.error,
            })}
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
              selectedId ? (
                <ContentNotice
                  variant="compact"
                  icon={BellRing}
                  title="Subscription unavailable"
                  description="This subscription may have been deleted or you may no longer have access."
                />
              ) : (
                <ContentNotice
                  variant="compact"
                  icon={BellRing}
                  title="No subscriptions yet"
                  description={`Choose the records or conversations ${name} should follow and what it should do when something changes.`}
                />
              )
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
                          selected={!!selectedId}
                          agentName={name}
                          organizationId={organizationId}
                          onEdit={openEditor}
                          memory={
                            kind === "harness" && (
                              <AgentMemory
                                agentId={agentId}
                                homeDevice={homeDevice}
                                scope={{ kind: "subscription", id: subscription.id }}
                              />
                            )
                          }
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
                                  toast.success(
                                    `${nameOf(row)} ${paused ? "paused" : "turned on"}.`,
                                  ),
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
        </SettingsSection>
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
      </SourceWarnings>
      {deleting && (
        <ConfirmDialog
          title={`Delete the subscription to ${nameOf(deleting)}?`}
          description={`${name} stops hearing about these changes. This subscription’s memory is removed when its home desktop next syncs. Work it already did stays in its work and your conversations. You can’t undo this.`}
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
