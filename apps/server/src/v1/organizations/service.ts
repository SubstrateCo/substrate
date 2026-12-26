import { canShareInvitation, organizationSettingsAccess } from "@substrate/contracts/auth/roles";
import { desktopHandoffURL } from "@substrate/contracts/desktop/links";

import type { SettingsScope, WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import { FeatureFlags, withFeatureFlags } from "../feature-flags/service";
import { Effect } from "effect";

export function createOrganizationService(deps: { apiURL: string }) {
  return {
    featureFlags(scope: WorkspaceScope) {
      return withFeatureFlags(
        scope,
        Effect.gen(function* () {
          const service = yield* FeatureFlags;
          return { organizationId: scope.organizationId, flags: yield* service.snapshot };
        }),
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
    /** The workspace, its app settings and its billing notice: every window reads them at start. */
    async current(this: void, scope: WorkspaceScope) {
      const { organizations, billing } = scope.repositories;
      const [summary, apps] = await Promise.all([organizations.summary(), organizations.apps()]);
      return { ...summary, apps, billing: billing.notice() };
    },
    async invitationLink(scope: WorkspaceScope, invitationId: string) {
      const invitation = await scope.repositories.organizations.pendingInvitation(invitationId);
      if (!canShareInvitation(invitation.viewerRole, invitation.role))
        throw new ServiceError("NOT_FOUND", "Invitation not found.");
      const path = `/accept-invitation/${encodeURIComponent(invitation.id)}`;
      return { url: desktopHandoffURL(path, deps.apiURL) };
    },
  };
}
export type OrganizationService = ReturnType<typeof createOrganizationService>;
