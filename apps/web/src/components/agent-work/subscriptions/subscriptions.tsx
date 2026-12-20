import type { SubscriptionView } from "@substrate/contracts/agent-work";
import type { AgentKind } from "@substrate/contracts/agents";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useAutomationCrud } from "../work-hooks";
import { AutomationShell, GroupedSettingsList } from "../work-ui";
import { SubscriptionEditor } from "./subscription-editor";
import { SubscriptionRow } from "./subscription-row";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { AgentMemory } from "@/components/agents/settings/memory/agent-memory";
import { ContentNotice } from "@/components/feedback/content-notice";
import { SettingsSection } from "@/components/layout/settings";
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
import { useSubscriptionActions } from "@/queries/agent-work/mutations";
import { subscriptionsOptions } from "@/queries/agent-work/server";
import { BellRing, Plus } from "lucide-react";
import { toast } from "sonner";

const groupTitles: Record<SubscriptionGroup, string> = { active: "Active", paused: "Paused" };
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
  const toggles = useSubscriptionActions(userId, organizationId, {
    update: "We couldn’t change this subscription. Try again.",
  });
  const askAgent = useAgentAction();
  const crud = useAutomationCrud<SubscriptionView>(actions, "Subscription");
  const items = (subscriptions.data ?? []).filter((row) => !selectedId || row.id === selectedId);
  const editing = items.find(
    (row) => row.id === crud.editor.value && subscriptionTarget(row).kind !== "hidden",
  );
  const save = (draft: SubscriptionDraft) => {
    if (!editing)
      return actions.create.mutate(
        { userAgentId: agentId, ...subscriptionCreateFields(draft) },
        { onSuccess: crud.onSaved("created") },
      );
    const changes = subscriptionChanges(editing, draft);
    if (!Object.keys(changes).length) return crud.close();
    actions.update.mutate(
      { subscriptionId: editing.id, changes },
      { onSuccess: crud.onSaved("saved") },
    );
  };
  const openEditor = (id: string) => {
    if (kind === "external") return crud.editor.open(id);
    const subscription = subscriptions.data?.find((row) => row.id === id);
    askAgent(
      {
        ownAgentId: agentId,
        body: subscription
          ? `Update your subscription to ${JSON.stringify(nameOf(subscription))} (subscription ID: ${subscription.id}). Keep other settings unchanged. Changes: `
          : "Watch these records or conversations for me: \nTell me only when: \nReport here: ",
      },
      () => crud.editor.open(id),
    );
  };
  return (
    <AutomationShell
      agentId={agentId}
      region={crud.region}
      deleteDialog={
        crud.deletion.value &&
        crud.deleteDialogProps(
          crud.deletion.value,
          `Delete the subscription to ${nameOf(crud.deletion.value)}?`,
          `${name} stops hearing about these changes. This subscription’s memory is removed when its home desktop next syncs. Work it already did stays in its work and your conversations. You can’t undo this.`,
          "Subscription deleted.",
        )
      }
    >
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
        <GroupedSettingsList
          items={items}
          groups={groupSubscriptions(items).map(({ group, subscriptions: rows }) => ({
            key: group,
            title: groupTitles[group],
            items: rows,
          }))}
          loading={subscriptions.isPending}
          error={subscriptions.error}
          label="Subscriptions"
          noun="subscriptions"
          onRetry={() => void subscriptions.refetch()}
          empty={
            <ContentNotice
              variant="compact"
              icon={BellRing}
              title={selectedId ? "Subscription unavailable" : "No subscriptions yet"}
              description={
                selectedId
                  ? "This subscription may have been deleted or you may no longer have access."
                  : `Choose the records or conversations ${name} should follow and what it should do when something changes.`
              }
            />
          }
          renderRow={(subscription) => (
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
              onDelete={(row) => crud.deletion.open(row)}
              togglingId={
                toggles.update.isPending ? toggles.update.variables.subscriptionId : undefined
              }
              onPausedChange={(row, paused) =>
                toggles.update.mutate(
                  { subscriptionId: row.id, changes: { paused } },
                  {
                    onSuccess: () =>
                      toast.success(`${nameOf(row)} ${paused ? "paused" : "turned on"}.`),
                  },
                )
              }
            />
          )}
        />
      </SettingsSection>
      {crud.editor.value && (editing || crud.editor.value === "new") && (
        <SubscriptionEditor
          key={crud.editor.value}
          agentName={name}
          editing={editing && { ...editing, name: nameOf(editing) }}
          supportsTaskVariants={kind === "harness"}
          initial={editing ? subscriptionDraft(editing) : blankSubscriptionDraft()}
          pending={crud.pending}
          error={crud.saveError}
          onSave={save}
          onCancel={crud.close}
          onRestoreFocus={crud.editor.restoreFocus}
        />
      )}
    </AutomationShell>
  );
}
