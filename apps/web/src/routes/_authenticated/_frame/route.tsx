import { createFileRoute, Outlet } from "@tanstack/react-router";

import { useMeetingWindowRoute } from "@/components/meetings/window/use-meeting-window-route";
import { ComposerDraftProvider } from "@/components/messaging/composer/composer-drafts";
import { OrganizationAppsProvider } from "@/components/workspace/apps/organization-apps";
import { WorkspaceFrame } from "@/components/workspace/workspace-frame";
import { organizationAppsOptions } from "@/queries/organizations/apps/apps";
import { requireActiveOrganization } from "@/route-guards/organizations";

export const Route = createFileRoute("/_authenticated/_frame")({
  beforeLoad: async ({ context }) => {
    const { session, user } = context.session;
    const activeOrganization = session.activeOrganizationId
      ? await requireActiveOrganization(context.queryClient, session.activeOrganizationId, {
          userId: user.id,
        })
      : null;
    return { activeOrganization };
  },
  loader: async ({ context }) => {
    const { session, user } = context.session;
    if (session.activeOrganizationId)
      // A workspace route already seeded them from the current-workspace read.
      await context.queryClient
        .query({
          ...organizationAppsOptions(session.activeOrganizationId, user.id),
          staleTime: "static",
        })
        .catch(() => {
          // The provider keeps the existing unavailable-app error and retry controls.
        });
  },
  component: FrameLayout,
});

function FrameLayout() {
  const { session } = Route.useRouteContext();
  const meetingWindow = useMeetingWindowRoute();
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
        {meetingWindow ? (
          <Outlet />
        ) : (
          <WorkspaceFrame
            userId={session.user.id}
            organizationId={session.session.activeOrganizationId}
            name={session.user.name}
            image={session.user.image}
          >
            <Outlet />
          </WorkspaceFrame>
        )}
      </OrganizationAppsProvider>
    </ComposerDraftProvider>
  );
}
