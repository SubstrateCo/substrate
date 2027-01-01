import type { QueryClient } from "@tanstack/react-query";
import type { AnyRouter } from "@tanstack/react-router";

import { setActiveOrganization } from "@/lib/auth/organization";
import { lastViewed, preferences } from "@/lib/device-preferences";
import { shownInSidebar } from "@/lib/messaging/hidden-conversations";
import { confirmDiscardDrafts } from "@/lib/navigation/unsaved-drafts";
import { refreshSession } from "@/queries/auth/session";
import { queryKeys } from "@/queries/keys";
import { conversationsQueryOptions, messagesQueryOptions } from "@/queries/messaging/options";
import { prepareWorkspaceReturn } from "@/queries/organizations/workspace-return";

async function preloadMessages(
  client: QueryClient,
  organizationId: string,
  userId: string,
  restoreConversation: boolean,
) {
  const directory = conversationsQueryOptions(organizationId);
  const rows = await client.query(directory);
  if (!restoreConversation || !rows.length) return;
  // Only the freshly authorized directory can restore a desktop selection.
  if (client.getQueryData(directory.queryKey) !== rows) return;
  const visible = rows.filter(
    (row) => row.joined && row.kind !== "discussion" && shownInSidebar(row),
  );
  const selected = lastViewed(
    preferences.lastConversation({ userId, organizationId }).read(),
    visible.map((row) => row.id),
  );
  if (selected) await client.query(messagesQueryOptions(organizationId, selected));
}

export async function switchOrganizationInApp(
  organizationId: string,
  userId: string,
  client: QueryClient,
  router: Pick<AnyRouter, "navigate" | "clearCache">,
  restoreConversation: boolean,
  actions = { setActiveOrganization, refreshSession },
) {
  if (!(await confirmDiscardDrafts())) return false;
  await actions.setActiveOrganization(organizationId);
  try {
    await client.cancelQueries({ queryKey: queryKeys.session, exact: true });
    const session = await actions.refreshSession(client);
    if (!session || session.user.id !== userId) {
      client.clear();
      throw new Error("Your session changed. Select your workspace again.");
    }
    if (!session.user.emailVerified || session.session.activeOrganizationId !== organizationId)
      throw new Error("Your session changed. Select your workspace again.");
    await prepareWorkspaceReturn(client, organizationId, session.user.id);
    void preloadMessages(client, organizationId, userId, restoreConversation).catch(() => {
      // The messages workspace owns directory and history errors and retry.
    });
    router.clearCache();
    await router.navigate({
      to: "/messages",
      search: { workspaceId: organizationId },
      replace: true,
      ignoreBlocker: true,
    });
  } catch (error) {
    // Activation is committed on the server. Never leave the old record route open.
    try {
      router.clearCache();
      await client.cancelQueries({ queryKey: queryKeys.session, exact: true });
      const session = await actions.refreshSession(client);
      if (!session || session.user.id !== userId) {
        client.clear();
        client.setQueryData(queryKeys.session, session ?? null);
      }
      if (!session) throw new Error("Your session is no longer available.");
      await router.navigate({
        to: "/organizations",
        search: {},
        replace: true,
        ignoreBlocker: true,
      });
    } catch {
      // A broken session read or router must not strand the old workspace on screen.
      window.location.assign("/organizations");
    }
    throw error;
  }
  return true;
}
