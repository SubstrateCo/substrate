import type { AppId } from "@substrate/contracts/apps";
import { canShareInvitation } from "@substrate/contracts/auth/roles";
import { organizationSettingsAccess } from "@substrate/contracts/auth/settings-access";
import { desktopHandoffURL } from "@substrate/contracts/desktop/links";
import type { manageResource } from "@substrate/contracts/organizations/resources";

import type { CommittedPublisher } from "../../shared/committed";
import type { SettingsScope, WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import type { z } from "zod";

export function createOrganizationService(deps: { apiURL: string; publish: CommittedPublisher }) {
  return {
    resources(scope: WorkspaceScope) {
      return serviceResult(() => scope.repositories.resources.list());
    },
    manageResource(scope: WorkspaceScope, input: z.output<typeof manageResource>) {
      return serviceResult(async () =>
        deps.publish(await scope.repositories.resources.manage(input)),
      );
    },
    apps(scope: WorkspaceScope) {
      return serviceResult(() => scope.repositories.organizations.apps());
    },
    updateApps(scope: WorkspaceScope, apps: AppId[]) {
      return serviceResult(async () =>
        deps.publish(await scope.repositories.organizations.updateApps(apps)),
      );
    },
    settingsAccess({ session, role }: SettingsScope) {
      return serviceResult(async () => {
        const organizationId = session?.session.activeOrganizationId;
        if (!organizationId || role === null) return null;
        const access = organizationSettingsAccess(role);
        return access.allowed ? { organizationId, isOwner: access.isOwner } : null;
      });
    },
    /** The workspace and its app settings: every window reads both when it starts. */
    current(scope: WorkspaceScope) {
      return serviceResult(async () => {
        const { organizations } = scope.repositories;
        const [summary, apps] = await Promise.all([organizations.summary(), organizations.apps()]);
        return { ...summary, apps };
      });
    },
    people(scope: WorkspaceScope) {
      return serviceResult(() => scope.repositories.organizations.people());
    },
    invitationLink(scope: WorkspaceScope, invitationId: string) {
      return serviceResult(async () => {
        const invitation = await scope.repositories.organizations.pendingInvitation(invitationId);
        if (!canShareInvitation(invitation.viewerRole, invitation.role))
          throw new ServiceError("NOT_FOUND", "Invitation not found.");
        const path = `/accept-invitation/${encodeURIComponent(invitation.id)}`;
        return { url: desktopHandoffURL(path, deps.apiURL) };
      });
    },
  };
}
export type OrganizationService = ReturnType<typeof createOrganizationService>;
