import type { QueryClient } from "@tanstack/react-query";
import type { AnyRouter } from "@tanstack/react-router";

import { setActiveOrganization } from "@/lib/auth/organization";
import { confirmDiscardDrafts } from "@/lib/navigation/unsaved-drafts";
import { refreshSession } from "@/queries/auth/session";
import { queryKeys } from "@/queries/keys";
import { prepareWorkspaceReturn } from "@/queries/organizations/workspace-return";

export async function switchOrganizationInApp(
  organizationId: string,
  userId: string,
  client: QueryClient,
  router: Pick<AnyRouter, "navigate" | "clearCache">,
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
