import type { AppId } from "@substrate/contracts/apps";
import { canShareInvitation, organizationSettingsAccess } from "@substrate/contracts/auth/roles";
import { desktopHandoffURL } from "@substrate/contracts/desktop/links";
import type { manageResource } from "@substrate/contracts/organizations/resources";

import type { CommittedPublisher } from "../../shared/committed";
import type { SettingsScope, WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import { FeatureFlags, withFeatureFlags } from "../feature-flags/service";
import { Effect } from "effect";
import type { z } from "zod";

export function createOrganizationService(deps: { apiURL: string; publish: CommittedPublisher }) {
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
    /** The workspace, its app settings and its billing notice: every window reads them at start. */
    current(scope: WorkspaceScope) {
      return serviceResult(async () => {
        const { organizations, billing } = scope.repositories;
        const [summary, apps] = await Promise.all([organizations.summary(), organizations.apps()]);
        return { ...summary, apps, billing: billing.notice() };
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
