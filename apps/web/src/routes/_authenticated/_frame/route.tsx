import { createFileRoute, Outlet } from "@tanstack/react-router";

import { ComposerDraftProvider } from "@/components/messaging/composer/composer-drafts";
import { OrganizationAppsProvider } from "@/components/workspace/apps/organization-apps";
import { WorkspaceFrame } from "@/components/workspace/workspace-frame";
import { organizationAppsOptions } from "@/queries/organizations/apps/apps";

export const Route = createFileRoute("/_authenticated/_frame")({
  loader: async ({ context }) => {
    const { session, user } = context.session;
    if (session.activeOrganizationId)
      await context.queryClient
        .query(organizationAppsOptions(session.activeOrganizationId, user.id))
        .catch(() => {
          // The provider keeps the existing unavailable-app error and retry controls.
        });
  },
  component: FrameLayout,
});

function FrameLayout() {
  const { session } = Route.useRouteContext();
  return (
    <ComposerDraftProvider
      key={`${session.session.id}:${session.user.id}:${session.session.activeOrganizationId ?? ""}`}
      organizationId={session.session.activeOrganizationId ?? null}
    >
      <OrganizationAppsProvider
        key={session.session.activeOrganizationId ?? ""}
        userId={session.user.id}
        organizationId={session.session.activeOrganizationId}
      >
        <WorkspaceFrame
          userId={session.user.id}
          organizationId={session.session.activeOrganizationId}
          name={session.user.name}
          image={session.user.image}
        >
          <Outlet />
        </WorkspaceFrame>
      </OrganizationAppsProvider>
    </ComposerDraftProvider>
  );
}
